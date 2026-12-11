// Prompt 2.4.1 (Checkpoint C): the Settings Center audit, as data.
//
// Every stored preference field (AppSettings, its module, calendar and notification preferences, and this device's
// local preferences) is accounted for exactly once:
//   - a registered setting binds it (SettingDefinition.binding, filled by the registry helpers), or
//   - a registered panel setting edits it (PANEL_BINDINGS below: the panel is the field's editor), or
//   - it is not a preference, or not yet individually registered, and NON_SETTING_FIELDS says what it is and why.
// tests/settingsCoverage241.test.ts reads the type declarations and fails when a field is unaccounted for, accounted
// for twice, or a binding names a field that does not exist, so a new stored field cannot slip past the Settings
// Center. Nothing here changes how or where a value is stored.

import { SETTINGS_REGISTRY, type SettingDefinition } from './settingsRegistry';

/** The audited stores, as `<store>.<field>` path prefixes. */
export const AUDITED_STORES = {
  AppSettings: 'settings',
  ModuleCustomizationPrefs: 'settings.modulePrefs',
  CalendarViewPrefs: 'settings.calendarPrefs',
  NotificationPreferences: 'settings.notificationPrefs',
  DeviceLocalPrefs: 'device',
} as const;

/** Stored fields edited by each registered panel setting (the panel is the field's one editor). */
export const PANEL_BINDINGS: Readonly<Record<string, readonly string[]>> = {
  'layout.gameMenu': [],
  'layout.computer': [],
  'appearance.theme': ['settings.themePresetId', 'settings.customTokens', 'settings.binderTabs'],
  'appearance.eventCategories': ['settings.eventCategories'],
  'today.panel': ['settings.customDailyNoteSections', 'settings.maxFavorites', 'settings.spreadPaperOverrides'],
  'calendar.panel': ['settings.calendars', 'settings.secondaryTimeZone', 'settings.calendarPrefs.majorLineColor'],
  'task_calendar.panel': ['settings.schedulingContexts'],
  'time_suite.clock': ['settings.clockConfig'],
  'time_suite.bar': ['device.timeBar'],
  'time_suite.notifications': [
    'settings.notificationPrefs.soundEnabled', 'settings.notificationPrefs.osPushEnabled',
    'settings.notificationPrefs.vibrateEnabled', 'settings.notificationPrefs.quietHoursStart', 'settings.notificationPrefs.quietHoursEnd',
    'settings.notificationPrefs.chimeStyle', 'settings.notificationPrefs.notifyTimers', 'settings.notificationPrefs.notifyAlarms',
    'settings.notificationPrefs.notifyEvents', 'settings.notificationPrefs.eventLeadMinutes', 'settings.notificationPrefs.notifyStopwatch',
    'settings.notificationPrefs.stopwatchIntervalMin', 'settings.notificationPrefs.persistentClockNotification',
    'settings.notificationPrefs.persistentTimerNotification', 'settings.notificationPrefs.persistentStopwatchNotification',
    'settings.notificationPrefs.timerNotificationActions', 'settings.notificationPrefs.stopwatchNotificationActions',
    'settings.notificationPrefs.liveChronometerEnabled', 'settings.notificationPrefs.timerQuickAddSec',
    'settings.notificationPrefs.timerCustomLayoutEnabled',
    'settings.notificationPrefs.timerShowProgressBar', 'settings.notificationPrefs.timerGroupMode',
    'settings.notificationPrefs.timerCompletedBehavior', 'settings.notificationPrefs.timerLockScreenVisible',
    'settings.notificationPrefs.audioRouting', 'settings.notificationPrefs.categoryPrefs', 'settings.ntfyPushUrl', 'settings.notificationsEnabled',
  ],
  'music.audio': ['settings.musicConfig'],
  'diary.panel': ['settings.customMoods', 'settings.customDiaryPrompts', 'settings.diaryRatingScale'],
  'quick_glance.panel': ['settings.quickGlanceWidgets', 'settings.quickGlanceActions'],
  // These two open their connection pages; the values they lead to are listed in NON_SETTING_FIELDS until 2.4.7.
  'smart_home.connection': [],
  'ai_assistant.connection': [],
  'navigation.bottomBar': [
    'settings.mobilePrimaryTabs', 'settings.mobileNavCustomLabels', 'settings.mobileNavConfig', 'settings.mobileNavScope',
    'device.mobilePrimaryTabs', 'device.mobileNavCustomLabels', 'device.mobileNavConfig',
  ],
  'navigation.modules': ['settings.enabledModules', 'settings.hiddenSidebarViews', 'settings.customTabs'],
  'sync.policy': ['settings.syncPolicy', 'settings.operatingMode', 'settings.gpuConfig'],
  'security.pairing': [],
  'diagnostics.storage': [],
};

export type NonSettingKind =
  | 'state'        // runtime or navigation state, caches, timestamps, migration flags: not a preference
  | 'identity'     // the signed-in account and entitlement (Prompts 07 and 08)
  | 'credential'   // a secret or a reference to one: never shown as a setting
  | 'content'      // user-created lists and definitions, edited where they are used, not settings
  | 'layout'       // the layout system's own state, edited in the Layout Explorer and layout pages
  | 'unregistered' // a real preference edited on its existing page, not yet individually registered
  | 'fixed';       // a stored default that nothing edits yet

export interface NonSettingField {
  kind: NonSettingKind;
  reason: string;
  /** For unregistered and fixed defaults: the redesign batch that registers or removes it. */
  batch?: string;
}

const state = (reason: string): NonSettingField => ({ kind: 'state', reason });
const identity = (reason: string): NonSettingField => ({ kind: 'identity', reason });
const credential = (reason: string): NonSettingField => ({ kind: 'credential', reason });
const content = (reason: string): NonSettingField => ({ kind: 'content', reason });
const layout = (reason: string): NonSettingField => ({ kind: 'layout', reason });
const unregistered = (reason: string, batch: string): NonSettingField => ({ kind: 'unregistered', reason, batch });
const fixed = (reason: string, batch: string): NonSettingField => ({ kind: 'fixed', reason, batch });

export const NON_SETTING_FIELDS: Readonly<Record<string, NonSettingField>> = {
  // AppSettings: identity, sync and runtime state
  'settings.id': state('The stored record key.'),
  'settings.deviceId': state('Identifies this installation for sync.'),
  'settings.activeWorkspaceId': state('The workspace now open, chosen from the workspace switcher.'),
  'settings.activeProfileId': state('The profile now open.'),
  'settings.collapsedSidebarGroups': state('Which sidebar groups are collapsed, remembered as you use the sidebar.'),
  'settings.syncServerUrl': state('The paired server address, set by pairing and the connection manager.'),
  'settings.syncFallbackUrl': state('A fallback server address learned during pairing.'),
  'settings.syncFallbackEndpoints': state('Fallback server routes learned during pairing.'),
  'settings.legacySignInMayBeExposed': state('A migration flag for older sign-in storage.'),
  'settings.legacyNotificationMayBeExposed': state('A migration flag for older notification storage.'),
  'settings.credentialRotatedAt': state('When credentials were last rotated.'),
  'settings.lastSyncSeq': state('Sync progress.'),
  'settings.lastSyncScopeKey': state('Sync progress.'),
  'settings.lastSyncAt': state('Sync progress.'),
  'settings.lastSyncServerId': state('Sync progress.'),
  'settings.lastSyncEpoch': state('Sync progress.'),
  'settings.restoredFromBackupAt': state('When a backup was last restored.'),
  'settings.syncEndpointProofServerIds': state('Servers that proved their identity on a route.'),
  'settings.weatherLat': state('Coordinates of the weather location, set by the weather card.'),
  'settings.weatherLon': state('Coordinates of the weather location, set by the weather card.'),
  'settings.weatherLocationName': state('The weather location chosen on the weather card.'),
  'settings.cachedWeather': state('The last weather report.'),
  'settings.manualWorkspaceOverrideId': state('A workspace chosen by hand until the schedule next changes it.'),
  'settings.mobileNavFavorites': state('Favorites pinned from the navigation menu as you use it.'),
  'settings.mobileNavRecentViews': state('Recently opened views.'),
  'settings.activeContextModeId': state('The context mode now active.'),
  'settings.onboardingCompleted': state('Whether first-run setup has finished.'),
  'settings.favoriteStickerIds': state('Stickers marked as favorites while decorating.'),
  'settings.recentStickerIds': state('Recently used stickers.'),
  'settings.activeViewScope': state('Whose data the current view shows, chosen in the header.'),
  'settings.credentialRefs': credential('References to secrets kept in the device keystore.'),
  'settings.syncAuthToken': credential('The sync credential; managed by pairing, never shown as a setting.'),
  'settings.aiApiKey': credential('An AI service key; managed by the connection screen, never shown as a setting.'),
  'settings.signedInUserId': identity('The signed-in account (Prompts 07 and 08).'),
  'settings.signedInUsername': identity('The signed-in account (Prompts 07 and 08).'),
  'settings.signedInDisplayName': identity('The signed-in account (Prompts 07 and 08).'),
  'settings.signedInRole': identity('The signed-in account (Prompts 07 and 08).'),
  'settings.signedInServerId': identity('The signed-in account (Prompts 07 and 08).'),
  'settings.entitlement': identity('What this account may use; checked on the server.'),
  // AppSettings: user content stored with settings
  'settings.workspaces': content('Workspace definitions, edited in the workspace manager (full workspaces are Prompt 09).'),
  'settings.familyProfiles': content('Family profiles (Prompt 09).'),
  'settings.customTimerPresets': content('Timer presets made in the Time Suite.'),
  'settings.customThoughtPrompts': content('Prompts written in Thoughts.'),
  'settings.customRingtones': content('Ringtones imported for alarms.'),
  'settings.customNotebooks': content('Notebooks made in Notes.'),
  'settings.customMealFavorites': content('Favorite meals saved in Meals.'),
  'settings.reusableTaskTypes': content('Task types saved in Tasks.'),
  'settings.customDiaryCategories': content('Categories made in the Diary.'),
  'settings.shortcuts': content('Keyboard shortcuts and quick links the user assigned.'),
  'settings.workspaceSchedules': content('Rules that switch workspaces on a schedule, edited in the workspace manager.'),
  // AppSettings: the layout system
  'settings.interfaceMode': layout('Simple or Advanced, chosen on the Presentation modes page and during setup.'),
  'settings.layoutProfiles': layout('Saved layout profiles, edited in the Layout Explorer.'),
  'settings.simpleModeOverrides': layout('Advanced features kept on in Simple, chosen on the Presentation modes page.'),
  // AppSettings: real preferences on their existing pages, registered individually in the batch named
  'settings.mobileLayoutMode': unregistered('A legacy mobile layout choice on the Modules page; superseded by presentation modes for new layouts.', '2.4.8'),
  'settings.autoWorkspaceScheduleEnabled': unregistered('Switch workspaces on a schedule, on the Modules page.', '2.4.8'),
  'settings.defaultTimeZone': unregistered('The home time zone, on the Schedule page (needs a time-zone picker control).', '2.4.2'),
  'settings.aiEnabled': unregistered('Turns the AI assistant on, in the AI assistant module.', '2.4.7'),
  'settings.aiEndpoint': unregistered('Legacy AI endpoint, superseded by the AI assistant connection.', '2.4.7'),
  'settings.aiModel': unregistered('Legacy AI model choice, superseded by the AI assistant connection.', '2.4.7'),
  'settings.homeWidgets': unregistered('Widgets on the Home dashboard, chosen on Home itself.', '2.4.8'),
  'settings.factTopicFilter': unregistered('Fact topics, chosen on Today’s fact card.', '2.4.2'),
  'settings.spreadPreferences': unregistered('Spread options, chosen on Today and the Period planner.', '2.4.2'),
  'settings.customFactsDeck': content('Facts the user added on Today’s fact card.'),
  'settings.homeAssistantConfig': unregistered('The Home Assistant connection and dashboards, edited in Smart Home.', '2.4.7'),
  'settings.aiConfig': unregistered('The AI assistant’s model server and options, edited in the AI assistant.', '2.4.7'),
  'settings.connectionManagerConfig': unregistered('Connection routes and failover order, on the Connection Manager page.', '2.4.7'),
  'settings.todayLeftWidgets': fixed('Stored but not used by any screen; removed or wired when Today is redesigned.', '2.4.2'),
  'settings.todayRightWidgets': fixed('Stored but not used by any screen; removed or wired when Today is redesigned.', '2.4.2'),
  'settings.notificationPrefs.ntfyRelayEnabled': fixed('Stored but no screen edits it; wired or removed with notification routing.', '2.4.4'),
  'settings.notificationPrefs.timerNotificationLayout': fixed('Stored but no screen edits it; wired or removed with timer notifications.', '2.4.4'),
  'settings.calendarPrefs.minorLineColor': fixed('Only the major grid color has an editor; the minor color keeps its default.', '2.4.2'),
  // Calendar preferences without an editor yet
  'settings.calendarPrefs.timeLabelEveryMin': fixed('Stored but not used by the calendar; removed or wired when the Calendar is redesigned.', '2.4.2'),
  'settings.calendarPrefs.minFontPx': fixed('The smallest adaptive text size; needs a paired range control with the largest.', '2.4.2'),
  'settings.calendarPrefs.maxFontPx': fixed('The largest adaptive text size; needs a paired range control with the smallest.', '2.4.2'),
  // This device
  'device.id': state('The stored record key.'),
  'device.sidebarWidthPx': state('The sidebar width, remembered as you resize it.'),
  'device.sidebarCollapsed': state('Whether the sidebar is collapsed, remembered as you use it.'),
  'device.lastLocalBackupAt': state('Backup history.'),
  'device.lastLocalBackupFormat': state('Backup history.'),
  'device.lastVerifiedBackupAt': state('Backup history.'),
  'device.lastVerifiedBackupSummary': state('Backup history.'),
  'device.lastRestoreAt': state('Restore history.'),
  'device.lastRestoreVerified': state('Restore history.'),
  'device.lastRestoreSummary': state('Restore history.'),
  'device.phoneModeRecommendationDismissed': state('Whether the Phone layout suggestion was dismissed.'),
  'device.miniPlayerLayoutByMode': state('The mini player arrangement, remembered per layout as you change it.'),
  'device.presentationMode': layout('The application-wide layout on this device, chosen on the Presentation modes page.'),
  'device.layout': layout('Per-module layouts, customizations and shell options on this device, edited in the Layout Explorer.'),
  'device.alarmPins': state('Alarms pinned to notifications or the app top bar on this device, switched per alarm in its editor, its quick actions and the Time Suite bar.'),
  'device.alarmDelivery': state('Device-local occurrence claims and pending snoozes used by local alarm recovery.'),
  // Containers whose fields are audited one by one above
  'settings.calendarPrefs': state('Calendar preferences: each field is audited separately.'),
  'settings.modulePrefs': state('Module preferences: each field is audited separately.'),
  'settings.notificationPrefs': state('Notification preferences: each field is audited separately.'),
};

/** The stored fields a setting reads and writes: its own binding, or its panel's. */
export function settingBindings(setting: SettingDefinition): readonly string[] {
  return setting.binding ?? PANEL_BINDINGS[setting.id] ?? [];
}

/** Every bound path with the settings that bind it (more than one would be a duplicate editor of one value). */
export function boundPaths(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const setting of SETTINGS_REGISTRY) {
    for (const path of settingBindings(setting)) map.set(path, [...(map.get(path) ?? []), setting.id]);
  }
  return map;
}
