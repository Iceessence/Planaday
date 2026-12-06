// Prompt 1.6 (AUDIT-019): which parts of a backup may be restored, and which never leave this device.
// Every AppSettings key must be classified. TypeScript rejects a new settings field until it is listed here,
// so a future field cannot silently become restorable (or silently overwrite device connections).
import type { AppSettings } from './types';

export type SettingsRestoreCategory =
  | 'appearance'
  | 'preferences'
  | 'modules'
  | 'workspaces'
  | 'profiles'
  | 'notifications'
  | 'integrations'
  | 'connections';

/** device: identity, sign-in, licence and sync cursor state of this installation. secret: credentials. */
export type SettingsKeyClass = SettingsRestoreCategory | 'device' | 'secret';

export type RestoreCategory = 'records' | 'attachments' | 'outbox' | 'native_state' | 'music_artwork' | 'music_data' | SettingsRestoreCategory;

/** Restore categories that carry data rather than settings keys. */
export const DATA_RESTORE_CATEGORIES: ReadonlySet<RestoreCategory> = new Set<RestoreCategory>([
  'records',
  'attachments',
  'outbox',
  'native_state',
  'music_artwork',
  'music_data',
]);

export const SETTINGS_KEY_CLASS: Record<keyof AppSettings, SettingsKeyClass> = {
  id: 'device',
  deviceId: 'device',
  activeWorkspaceId: 'workspaces',
  workspaces: 'workspaces',
  familyProfiles: 'profiles',
  activeProfileId: 'profiles',
  eventCategories: 'preferences',
  customTabs: 'modules',
  plannerTitle: 'appearance',
  cardRadius: 'appearance',
  mobileLayoutMode: 'appearance',
  uiScalePct: 'appearance',
  hiddenSidebarViews: 'modules',
  collapsedSidebarGroups: 'modules',
  creationMode: 'preferences',
  operatingMode: 'connections',
  syncServerUrl: 'connections',
  syncFallbackUrl: 'connections',
  syncFallbackEndpoints: 'connections',
  syncAuthToken: 'secret',
  credentialRefs: 'device',
  legacySignInMayBeExposed: 'device',
  legacyNotificationMayBeExposed: 'device',
  credentialRotatedAt: 'device',
  lastSyncSeq: 'device',
  lastSyncScopeKey: 'device',
  lastSyncAt: 'device',
  lastSyncServerId: 'device',
  lastSyncEpoch: 'device',
  restoredFromBackupAt: 'device',
  syncPolicy: 'connections',
  gpuConfig: 'integrations',
  weatherEnabled: 'preferences',
  weatherLocationName: 'preferences',
  weatherLat: 'preferences',
  weatherLon: 'preferences',
  weatherUnit: 'preferences',
  cachedWeather: 'device',
  factTopicFilter: 'preferences',
  customTimerPresets: 'preferences',
  customMoods: 'preferences',
  customDiaryPrompts: 'preferences',
  customThoughtPrompts: 'preferences',
  customRingtones: 'notifications',
  customNotebooks: 'preferences',
  customMealFavorites: 'preferences',
  defaultCurrency: 'preferences',
  calendars: 'preferences',
  calendarPrefs: 'preferences',
  maxFavorites: 'preferences',
  autoCarryOverTasks: 'preferences',
  preferredDailyEndTime: 'preferences',
  allowSchedulePastEndTime: 'preferences',
  schedulingContexts: 'preferences',
  reusableTaskTypes: 'preferences',
  customDailyNoteSections: 'preferences',
  dailyNotesMode: 'preferences',
  todayUpcomingDays: 'preferences',
  todayCompactMode: 'preferences',
  diaryRatingScale: 'preferences',
  customDiaryCategories: 'preferences',
  quickGlanceWidgets: 'modules',
  quickGlanceActions: 'modules',
  clockConfig: 'appearance',
  workspaceSchedules: 'workspaces',
  autoWorkspaceScheduleEnabled: 'workspaces',
  manualWorkspaceOverrideId: 'workspaces',
  themePresetId: 'appearance',
  customTokens: 'appearance',
  colorScheme: 'appearance',
  contrastLevel: 'appearance',
  paperMaterial: 'appearance',
  spreadPaperOverrides: 'appearance',
  paperGrain: 'appearance',
  bookSpineShadow: 'appearance',
  binderTabs: 'appearance',
  fontPairing: 'appearance',
  fontSizePx: 'appearance',
  lineHeight: 'appearance',
  density: 'appearance',
  iconPack: 'appearance',
  reducedMotion: 'appearance',
  hapticsEnabled: 'preferences',
  rtl: 'preferences',
  locale: 'preferences',
  dayBoundaryHour: 'preferences',
  weekStartsOn: 'preferences',
  showWeekends: 'preferences',
  defaultTimeZone: 'preferences',
  secondaryTimeZone: 'preferences',
  timeFormat: 'preferences',
  dailyCapacityHours: 'preferences',
  openBookLayout: 'appearance',
  showFactsWidget: 'modules',
  customFactsDeck: 'preferences',
  enabledModules: 'modules',
  startupView: 'modules',
  calendarDateClickAction: 'preferences',
  spreadPreferences: 'preferences',
  mobilePrimaryTabs: 'modules',
  mobileNavCustomLabels: 'modules',
  mobileNavFavorites: 'modules',
  mobileNavRecentViews: 'device',
  mobileNavScope: 'modules',
  activeContextModeId: 'preferences',
  lowEnergyMode: 'preferences',
  onboardingCompleted: 'device',
  homeWidgets: 'modules',
  todayLeftWidgets: 'modules',
  todayRightWidgets: 'modules',
  aiEnabled: 'integrations',
  aiEndpoint: 'integrations',
  aiApiKey: 'secret',
  aiModel: 'integrations',
  notificationsEnabled: 'notifications',
  notificationPrefs: 'notifications',
  ntfyPushUrl: 'secret',
  shortcuts: 'preferences',
  favoriteStickerIds: 'preferences',
  recentStickerIds: 'preferences',
  modulePrefs: 'modules',
  interfaceMode: 'modules',
  layoutProfiles: 'appearance',
  simpleModeOverrides: 'modules',
  carryForwardTasksInSimpleMode: 'modules',
  activeViewScope: 'preferences',
  signedInUserId: 'device',
  signedInUsername: 'device',
  signedInDisplayName: 'device',
  signedInRole: 'device',
  signedInServerId: 'device',
  entitlement: 'device',
  mobileNavConfig: 'modules',
  homeAssistantConfig: 'integrations',
  aiConfig: 'integrations',
  musicConfig: 'integrations',
  connectionManagerConfig: 'connections',
  syncEndpointProofServerIds: 'device',
};

export interface RestoreCategoryInfo {
  id: RestoreCategory;
  label: string;
  description: string;
  /** Selected when the person opens the restore dialog. */
  defaultSelected: boolean;
  /** Changes how this device connects to servers or services; needs explicit opt-in. */
  sensitive: boolean;
}

export const RESTORE_CATEGORIES: readonly RestoreCategoryInfo[] = [
  { id: 'records', label: 'Planner records', description: 'Tasks, events, notes, chores and every other planner item, with their revision history and time ledger.', defaultSelected: true, sensitive: false },
  { id: 'attachments', label: 'Attachments', description: 'Photos, documents and other files saved in the backup (ZIP backups only).', defaultSelected: true, sensitive: false },
  { id: 'outbox', label: 'Pending offline changes (outbox)', description: 'Unsynchronized edits, deletions and attachment uploads created while offline. Preserves original operation IDs to prevent duplicate sync effects, verifies account ownership, and never overwrites newer data.', defaultSelected: true, sensitive: false },
  { id: 'native_state', label: 'Stopwatches, timers & alarm state', description: 'Stopwatches with lap history, pinned world clocks, paused or running timers, and imported custom alarm sound links. Stale Android schedules and monotonic clocks are never copied; valid schedules rebuild safely on this device.', defaultSelected: true, sensitive: false },
  { id: 'music_artwork', label: 'Manual music covers', description: 'User-selected album and track cover overrides and their custom cover images. Regenerable provider caches are not backed up.', defaultSelected: true, sensitive: false },
  { id: 'music_data', label: 'Music listening history, ratings & playlists', description: 'Listening history with device attribution, exact ratings and rating history, device-specific ratings, smart playlists, saved queues, track annotations, duplicate exclusions, migration summaries and music changes still waiting to sync. Merged with this device: nothing here is replaced or deleted, and another account\'s music data is never restored.', defaultSelected: true, sensitive: false },
  { id: 'appearance', label: 'Appearance', description: 'Theme, paper, fonts, density and clock style.', defaultSelected: true, sensitive: false },
  { id: 'preferences', label: 'Planner preferences', description: 'Date, time, calendar, diary and planning preferences.', defaultSelected: true, sensitive: false },
  { id: 'modules', label: 'Modules and navigation', description: 'Enabled modules, tabs, widgets and navigation layout.', defaultSelected: true, sensitive: false },
  { id: 'workspaces', label: 'Workspaces', description: 'Workspace list and schedules. Existing workspaces are kept.', defaultSelected: true, sensitive: false },
  { id: 'profiles', label: 'Family profiles', description: 'Household profiles. Existing profiles are kept.', defaultSelected: true, sensitive: false },
  { id: 'notifications', label: 'Notification settings', description: 'Reminder, sound and alarm preferences. This device keeps its own until you choose this.', defaultSelected: false, sensitive: true },
  { id: 'integrations', label: 'Integration settings', description: 'Home Assistant, Navidrome, AI and GPU addresses and options. Passwords and tokens are never in backups.', defaultSelected: false, sensitive: true },
  { id: 'connections', label: 'Sync server addresses', description: 'Primary, LAN, Tailscale and fallback addresses. Applied only when they verify as your current server.', defaultSelected: false, sensitive: true },
] as const;

/** Parts of a device that a backup never carries, reported in every preview and result. */
export const NEVER_RESTORED: readonly { id: string; label: string; reason: string }[] = [
  { id: 'credentials', label: 'Sign-in tokens, passwords and API keys', reason: 'Never written to unencrypted backups. Device-bound Android Keystore and Windows DPAPI secrets stay on this device.' },
  { id: 'device-identity', label: 'Device identity and server binding', reason: 'Stays with this installation; replacement devices authorize separately.' },
  { id: 'sync-cursor', label: 'Sync sequence cursor and acknowledgement state', reason: 'This device keeps its own server sync position. Pending offline operations restore safely with their original operation IDs.' },
  { id: 'native-os-handles', label: 'Android PendingIntents, monotonic clocks & OS permissions', reason: 'Rebuilt safely from restored logical records and stopwatches. Restored alarms stay off until you turn them on, and OS permissions are checked live.' },
  { id: 'regenerable-music-cache', label: 'Offline audio downloads and regenerable artwork/catalog caches', reason: 'Re-downloaded or repaired from your music server to keep backups compact. Custom covers, listening history, ratings and smart playlists are backed up.' },
];

export function settingsKeysFor(category: SettingsRestoreCategory): Array<keyof AppSettings> {
  return (Object.keys(SETTINGS_KEY_CLASS) as Array<keyof AppSettings>).filter(key => SETTINGS_KEY_CLASS[key] === category);
}

export function isKnownSettingsKey(key: string): key is keyof AppSettings {
  return Object.prototype.hasOwnProperty.call(SETTINGS_KEY_CLASS, key);
}

/** Labels (never values) for credential fields that a backup could carry from an older release. */
export const CREDENTIAL_FIELD_LABELS: Partial<Record<keyof AppSettings, string>> = {
  syncAuthToken: 'Sync sign-in token',
  aiApiKey: 'AI API key',
  ntfyPushUrl: 'Push notification topic address',
};
