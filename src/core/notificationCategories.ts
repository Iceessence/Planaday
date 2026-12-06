// Prompt 2.1 (Checkpoint F): Canonical notification producer catalog, per-category preferences
// (information detail, lock-screen privacy, supported quick actions) and privacy-safe formatting.
// Exposes ONLY actions actually implemented today within Android and desktop OS limits; never fabricates features.

import type {
  MusicConfig,
  NotificationCategoryId,
  NotificationCategoryPrefs,
  NotificationDetailLevel,
  NotificationPreferences,
} from './types';

export interface NotificationActionDef {
  id: string;
  label: string;
  /** Required actions (such as Alarm Dismiss) cannot be switched off. */
  required?: boolean;
}

export interface NotificationCategoryDef {
  id: NotificationCategoryId;
  title: string;
  summary: string;
  androidChannelId: string;
  androidChannelName: string;
  /** Maximum simultaneous quick actions honored by the OS / notification layout. */
  maxActions: number;
  defaultDetailLevel: NotificationDetailLevel;
  defaultHideSensitiveOnLockScreen: boolean;
  defaultActions: readonly string[];
  supportedActions: readonly NotificationActionDef[];
  /** Honest note explaining OS authority or deferred items (Prompt 12). */
  notes: string;
}

export const NOTIFICATION_CATEGORIES: readonly NotificationCategoryDef[] = [
  {
    id: 'music',
    title: 'Music Playback (MediaSession)',
    summary: 'Track title, artist, album, front-cover artwork, playback state, position & duration; tapping opens Now Playing.',
    androidChannelId: 'media3_session',
    androidChannelName: 'Android Media3 MediaSession (OS media controls)',
    maxActions: 2,
    defaultDetailLevel: 'full',
    defaultHideSensitiveOnLockScreen: false,
    defaultActions: ['favorite', 'quick_rate'],
    supportedActions: [
      { id: 'favorite', label: 'Favorite / Unfavorite' },
      { id: 'rate_down', label: '-0.5★ Rating' },
      { id: 'rate_up', label: '+0.5★ Rating' },
      { id: 'quick_rate', label: 'Rate Song (Quick-Rate)' },
    ],
    notes: 'Play/Pause, Previous, Next and Seek are always provided by MediaSession; up to 2 custom actions appear alongside transport controls.',
  },
  {
    id: 'alarms',
    title: 'Smart Alarms & Medications',
    summary: 'Ringing alarm title, time, wake-up note & full-screen alert screen, plus optional upcoming-alarm lock-screen status.',
    androidChannelId: 'planaday_alarm_stream',
    androidChannelName: 'Planaday Alarms (planaday_alarm_stream / planaday_alarm_controls)',
    maxActions: 2,
    defaultDetailLevel: 'full',
    defaultHideSensitiveOnLockScreen: false,
    defaultActions: ['dismiss', 'snooze'],
    supportedActions: [
      { id: 'dismiss', label: 'Dismiss (required)', required: true },
      { id: 'snooze', label: 'Snooze' },
    ],
    notes: 'Alarm sound, full-screen intent and channel importance are governed by Android App Info → Notifications.',
  },
  {
    id: 'timers',
    title: 'Countdown Timers',
    summary: 'Live OS chronometer showing remaining time, progress bar & completion alert.',
    androidChannelId: 'planaday_chronometer',
    androidChannelName: 'Planaday Live Timers & Stopwatch (planaday_chronometer)',
    maxActions: 3,
    defaultDetailLevel: 'full',
    defaultHideSensitiveOnLockScreen: false,
    defaultActions: ['pause_resume', 'add_1m', 'stop'],
    supportedActions: [
      { id: 'pause_resume', label: 'Pause / Resume' },
      { id: 'add_1m', label: '+1 min' },
      { id: 'sub_1m', label: '-1 min' },
      { id: 'restart', label: 'Restart' },
      { id: 'stop', label: 'Stop' },
      { id: 'reset', label: 'Reset' },
      { id: 'open', label: 'Open Timer' },
    ],
    notes: 'Android notifications show up to 3 action buttons. Lock-screen visibility syncs directly to the native Chronometer builder.',
  },
  {
    id: 'stopwatch',
    title: 'Stopwatch',
    summary: 'Live ticking stopwatch chronometer with lap count & optional milestone chimes.',
    androidChannelId: 'planaday_chronometer',
    androidChannelName: 'Planaday Live Timers & Stopwatch (planaday_chronometer)',
    maxActions: 3,
    defaultDetailLevel: 'full',
    defaultHideSensitiveOnLockScreen: false,
    defaultActions: ['pause_resume', 'lap', 'stop'],
    supportedActions: [
      { id: 'pause_resume', label: 'Pause / Resume' },
      { id: 'lap', label: 'Record Lap' },
      { id: 'stop', label: 'Stop' },
      { id: 'reset', label: 'Reset' },
      { id: 'open', label: 'Open Stopwatch' },
    ],
    notes: 'Android notifications show up to 3 action buttons.',
  },
  {
    id: 'focus',
    title: 'Focus (Pomodoro & Intervals)',
    summary: 'Pomodoro focus/break live countdown on the Chronometer pipeline and completion alert.',
    androidChannelId: 'planaday_chronometer',
    androidChannelName: 'Planaday Live Timers & Stopwatch (planaday_chronometer)',
    maxActions: 3,
    defaultDetailLevel: 'full',
    defaultHideSensitiveOnLockScreen: false,
    defaultActions: ['pause_resume', 'stop', 'open'],
    supportedActions: [
      { id: 'pause_resume', label: 'Pause / Resume' },
      { id: 'stop', label: 'Stop' },
      { id: 'open', label: 'Open Focus' },
    ],
    notes: 'Interval step audio/speech runs while Planaday is active; Pomodoro sessions share the live Timer chronometer.',
  },
  {
    id: 'reminders',
    title: 'Reminders (Calendar Events & Chores)',
    summary: 'Upcoming calendar event lead-time alerts, daily due-chore digest and per-chore reminder times.',
    androidChannelId: 'planaday_alerts',
    androidChannelName: 'Planaday Alerts & Timers (planaday_alerts)',
    maxActions: 0,
    defaultDetailLevel: 'full',
    defaultHideSensitiveOnLockScreen: false,
    defaultActions: [],
    supportedActions: [],
    notes: 'Respects Quiet Hours. Per-reminder quick actions (Snooze / Mark Done) and Tasks/Routines/Sync/Backup/Smart Home OS routing are deferred to Consolidated Prompt 12.',
  },
  {
    id: 'updates',
    title: 'Software Updates',
    summary: 'Silent low-importance notice when a newer Verified Planaday version is published.',
    androidChannelId: 'planaday-software-updates',
    androidChannelName: 'Software updates (planaday-software-updates)',
    maxActions: 0,
    defaultDetailLevel: 'full',
    defaultHideSensitiveOnLockScreen: false,
    defaultActions: [],
    supportedActions: [],
    notes: 'Always silent and separate from alarms; tapping opens Settings → Software Updates. Never requests notification permission on its own.',
  },
] as const;

export interface NotificationProducerAuditRow {
  category: string;
  producer: string;
  sourceFiles: string;
  androidChannel: string;
  desktopOrWeb: string;
  currentActions: string;
  status: 'Active' | 'In-App Only (Deferred to Prompt 12)';
}

export const NOTIFICATION_PRODUCER_AUDIT: readonly NotificationProducerAuditRow[] = [
  {
    category: 'Music',
    producer: 'Media3 MediaSessionService & Web MediaSession',
    sourceFiles: 'android-native/PlanadayMediaService.java, android-native/PlanadayMediaPlugin.java, src/core/musicPlayer.ts, src/components/Shell/MusicMiniPlayer.tsx',
    androidChannel: 'Media3 managed session notification',
    desktopOrWeb: 'navigator.mediaSession (SMTC on Windows)',
    currentActions: 'Play/Pause, Prev, Next, Seek + up to 2 custom actions (Favorite, -0.5★, +0.5★, Quick-Rate); tap opens Now Playing',
    status: 'Active',
  },
  {
    category: 'Alarms',
    producer: 'Native AlarmManager + Foreground Service + Upcoming Status',
    sourceFiles: 'android-native/PlanadayAlarmAudioService.java, android-native/PlanadayAlarmScheduler.java, src/core/alarmAuthority.ts, src/core/AppContext.tsx',
    androidChannel: 'planaday_alarm_stream, planaday_alarm_controls, planaday_reminder_stream, planaday_status',
    desktopOrWeb: 'GlobalAlarmRingModal + Web Notification (when open)',
    currentActions: 'Dismiss, Snooze Nm, Full-Screen Alarm Activity; optional silent upcoming-alarm status',
    status: 'Active',
  },
  {
    category: 'Timers',
    producer: 'Native Chronometer Plugin + Completion Alert',
    sourceFiles: 'android-native/PlanadayChronometerPlugin.java, src/core/alarmAuthority.ts, src/core/nativeAlarms.ts, src/core/AppContext.tsx',
    androidChannel: 'planaday_chronometer, planaday_alarm_stream, planaday_alerts',
    desktopOrWeb: 'In-app toast + Web Notification + audio burst',
    currentActions: 'Up to 3 configurable buttons (Pause/Resume, +1m, -1m, Restart, Stop, Reset, Open)',
    status: 'Active',
  },
  {
    category: 'Stopwatch',
    producer: 'Native Chronometer Plugin + Milestone Alerts',
    sourceFiles: 'android-native/PlanadayChronometerPlugin.java, src/core/nativeAlarms.ts, src/modules/time/TimeSuiteView.tsx',
    androidChannel: 'planaday_chronometer, planaday_alerts',
    desktopOrWeb: 'In-app toast + Web Notification + chime',
    currentActions: 'Up to 3 configurable buttons (Pause/Resume, Record Lap, Stop, Reset, Open)',
    status: 'Active',
  },
  {
    category: 'Focus (Pomodoro / Intervals)',
    producer: 'Pomodoro on Timer Chronometer + In-App Interval Speech/Chime',
    sourceFiles: 'src/modules/time/TimeSuiteView.tsx, src/core/AppContext.tsx, android-native/PlanadayChronometerPlugin.java',
    androidChannel: 'planaday_chronometer, planaday_alerts (Pomodoro)',
    desktopOrWeb: 'In-app toast + Web Notification + speech/chime',
    currentActions: 'Uses Timer chronometer buttons (Pause/Resume, Stop, Open); Intervals are in-app only',
    status: 'Active',
  },
  {
    category: 'Live Clock Status',
    producer: 'Optional Silent Clock Status',
    sourceFiles: 'src/core/nativeAlarms.ts',
    androidChannel: 'planaday_status',
    desktopOrWeb: 'Not used on desktop/web',
    currentActions: 'Ongoing silent status (no quick actions)',
    status: 'Active',
  },
  {
    category: 'Calendar Events',
    producer: 'Foreground Event Lead-Time Scheduler',
    sourceFiles: 'src/core/AppContext.tsx, src/core/nativeAlarms.ts',
    androidChannel: 'planaday_alerts (via LocalNotifications)',
    desktopOrWeb: 'Web Notification + toast + chime (honors Quiet Hours)',
    currentActions: 'Tap opens Planaday (quick actions deferred to Prompt 12)',
    status: 'Active',
  },
  {
    category: 'Chores',
    producer: 'Daily Due-Chore Digest & Per-Chore Reminder Time',
    sourceFiles: 'src/core/AppContext.tsx, src/core/nativeAlarms.ts',
    androidChannel: 'planaday_alerts (via LocalNotifications)',
    desktopOrWeb: 'Web Notification + toast + chime (honors Quiet Hours)',
    currentActions: 'Tap opens Planaday (Mark Done / Defer actions deferred to Prompt 12)',
    status: 'Active',
  },
  {
    category: 'Medications',
    producer: 'Primary & Second Dose Reminder Loop',
    sourceFiles: 'src/core/AppContext.tsx, src/core/nativeAlarms.ts',
    androidChannel: 'planaday_alerts (gated by notifyAlarms)',
    desktopOrWeb: 'Web Notification + toast + chime',
    currentActions: 'Tap opens Planaday (Take / Skip actions deferred to Prompt 12)',
    status: 'Active',
  },
  {
    category: 'Software Updates',
    producer: 'Verified Channel Update Notifier',
    sourceFiles: 'src/core/softwareUpdatePlatforms.ts',
    androidChannel: 'planaday-software-updates (silent, importance 2)',
    desktopOrWeb: 'Silent Web Notification (only when permission already granted)',
    currentActions: 'Tap opens Settings → Software Updates',
    status: 'Active',
  },
  {
    category: 'Optional Server Push Relay',
    producer: 'Self-Hosted Docker ntfy Push Config & Test Endpoint',
    sourceFiles: 'src/core/nativeAlarms.ts, server/src/index.ts',
    androidChannel: 'External ntfy client (user-configured)',
    desktopOrWeb: 'Server-side HTTPS push relay',
    currentActions: 'External push delivery only',
    status: 'Active',
  },
  {
    category: 'Tasks & Routines',
    producer: 'No standalone OS push producer yet',
    sourceFiles: 'src/modules/plan/TasksView.tsx, src/modules/life/StudioExtrasView.tsx',
    androidChannel: 'None (deferred)',
    desktopOrWeb: 'In-app due indicators & Calendar/Today badges',
    currentActions: 'Deferred to Consolidated Prompt 12',
    status: 'In-App Only (Deferred to Prompt 12)',
  },
  {
    category: 'Sync, Backup & Storage Health',
    producer: 'In-app Recovery & Quota Banners',
    sourceFiles: 'src/App.tsx, src/components/Settings/RecoveryPanels.tsx',
    androidChannel: 'None (deferred)',
    desktopOrWeb: 'In-app alert banners & Settings diagnostics',
    currentActions: 'In-app Review / Manage Storage buttons (OS routing deferred to Prompt 12)',
    status: 'In-App Only (Deferred to Prompt 12)',
  },
  {
    category: 'Smart Home & Automations',
    producer: 'In-app Toast & Automation Rules',
    sourceFiles: 'src/core/automations.ts, src/modules/smarthome/SmartHomeView.tsx',
    androidChannel: 'None (deferred)',
    desktopOrWeb: 'In-app toast & Home Assistant service calls',
    currentActions: 'Deferred to Consolidated Prompt 12',
    status: 'In-App Only (Deferred to Prompt 12)',
  },
] as const;

const BY_ID = new Map<NotificationCategoryId, NotificationCategoryDef>(
  NOTIFICATION_CATEGORIES.map((def) => [def.id, def]),
);

export function getNotificationCategoryDef(id: NotificationCategoryId): NotificationCategoryDef {
  return BY_ID.get(id)!;
}

export function sanitizeCategoryActions(id: NotificationCategoryId, actions: readonly string[] | undefined): string[] {
  const def = getNotificationCategoryDef(id);
  const supported = new Set(def.supportedActions.map((a) => a.id));
  const required = def.supportedActions.filter((a) => a.required).map((a) => a.id);
  const requested = Array.isArray(actions) ? actions.filter((a) => supported.has(a)) : [...def.defaultActions];
  const merged = Array.from(new Set([...required, ...requested]));
  return def.maxActions <= 0 ? [] : merged.slice(0, def.maxActions);
}

export function resolveCategoryPrefs(
  id: NotificationCategoryId,
  prefs: NotificationPreferences,
  musicCfg?: Partial<MusicConfig>,
): Required<NotificationCategoryPrefs> {
  const def = getNotificationCategoryDef(id);
  const saved = prefs.categoryPrefs?.[id];

  let rawActions: readonly string[] | undefined = saved?.enabledActions;
  if (!rawActions) {
    if (id === 'timers' && Array.isArray(prefs.timerNotificationActions)) rawActions = prefs.timerNotificationActions;
    else if (id === 'stopwatch' && Array.isArray(prefs.stopwatchNotificationActions)) rawActions = prefs.stopwatchNotificationActions;
    else if (id === 'music' && Array.isArray(musicCfg?.mediaNotificationActions)) rawActions = musicCfg.mediaNotificationActions;
  }

  const hideSensitiveOnLockScreen =
    saved?.hideSensitiveOnLockScreen ??
    ((id === 'timers' || id === 'stopwatch' || id === 'focus') && prefs.timerLockScreenVisible === false
      ? true
      : def.defaultHideSensitiveOnLockScreen);

  return {
    detailLevel: saved?.detailLevel ?? def.defaultDetailLevel,
    hideSensitiveOnLockScreen,
    enabledActions: sanitizeCategoryActions(id, rawActions),
  };
}

export function toggleCategoryAction(
  id: NotificationCategoryId,
  currentActions: readonly string[],
  actionId: string,
): string[] {
  const def = getNotificationCategoryDef(id);
  const actionDef = def.supportedActions.find((a) => a.id === actionId);
  if (!actionDef) return sanitizeCategoryActions(id, currentActions);
  if (actionDef.required) return sanitizeCategoryActions(id, currentActions);
  const clean = sanitizeCategoryActions(id, currentActions);
  if (clean.includes(actionId)) {
    return sanitizeCategoryActions(id, clean.filter((a) => a !== actionId));
  }
  if (clean.length >= def.maxActions) {
    return clean;
  }
  return sanitizeCategoryActions(id, [...clean, actionId]);
}

const PRIVATE_FALLBACKS: Record<NotificationCategoryId, { title: string; body: string }> = {
  music: { title: 'Planaday Music', body: 'Playback active' },
  alarms: { title: 'Planaday Alarm', body: 'Scheduled alarm alert' },
  timers: { title: 'Planaday Timer', body: 'Timer update' },
  stopwatch: { title: 'Planaday Stopwatch', body: 'Stopwatch milestone' },
  focus: { title: 'Planaday Focus', body: 'Focus session update' },
  reminders: { title: 'Planaday Reminder', body: 'Open Planaday to view details.' },
  updates: { title: 'Planaday Update', body: 'A verified software update is available.' },
};

/**
 * Formats notification title & body according to the user's per-category information detail and
 * lock-screen privacy preferences without mutating the underlying record.
 */
export function formatNotificationContent(
  category: NotificationCategoryId,
  title: string,
  body: string,
  prefs: NotificationPreferences,
): { title: string; body: string } {
  const resolved = resolveCategoryPrefs(category, prefs);
  if (resolved.detailLevel === 'private' || resolved.hideSensitiveOnLockScreen) {
    if (resolved.detailLevel === 'private') {
      return { ...PRIVATE_FALLBACKS[category] };
    }
    // hideSensitiveOnLockScreen with non-private detail keeps generic summary so sensitive alarm/reminder titles and notes stay hidden
    return {
      title: (category === 'reminders' || category === 'alarms') ? PRIVATE_FALLBACKS[category].title : title,
      body: PRIVATE_FALLBACKS[category].body,
    };
  }
  if (resolved.detailLevel === 'compact') {
    const firstLine = body.split(/\r?\n/)[0]?.trim() ?? '';
    const shortBody = firstLine.length > 72 ? `${firstLine.slice(0, 71).trimEnd()}…` : firstLine;
    return { title, body: shortBody };
  }
  return { title, body };
}
