// Simple Mode & Advanced Mode Interface Controller
// Completely decoupled from commercial entitlements so both Free and Pro/Owner users
// can enjoy Simple Mode or selectively opt into individual advanced capabilities without losing data.

import type { AdvancedFeatureKey, AppSettings, ModuleId, NavView } from './types';

export const SIMPLE_MODE_CORE_VIEWS: readonly NavView[] = [
  'calendar',
  'today',
  'notes',
  'tasks',
  'chores',
  'diary',
] as const;

export const SIMPLE_MODE_CORE_MODULES: readonly ModuleId[] = [
  'calendar',
  'today',
  'notes',
  'tasks',
  'chores',
  'diary',
] as const;

export interface AdvancedFeatureOption {
  key: AdvancedFeatureKey;
  label: string;
  description: string;
}

export const ADVANCED_FEATURE_CATALOG: readonly AdvancedFeatureOption[] = [
  {
    key: 'task_carry_forward',
    label: 'Auto Carry-Forward Unfinished Tasks',
    description: 'Carry unfinished date-specific tasks forward into Today instead of keeping them on their original day.',
  },
  {
    key: 'independent_daily_notes',
    label: 'Independent Daily Notes on Today',
    description: 'Show multiple separate date-linked notes alongside your single daily journal.',
  },
  {
    key: 'advanced_calendar_tools',
    label: 'Advanced Calendar Controls',
    description: 'Show quick templates, multi-calendar layers, overlap policies, drag tray, dual time zones, and ICS import/export.',
  },
  {
    key: 'advanced_task_filters',
    label: 'Advanced Tasks (Board, Timers & Energy Filters)',
    description: 'Show Kanban Board view, live task timers, learned duration stats, and priority/energy filters.',
  },
  {
    key: 'chore_analytics',
    label: 'Chore Room Health & Analytics',
    description: 'Show room freshness decay cards, historical replay date, recurrence options, and supply deduction controls.',
  },
  {
    key: 'diary_trackers',
    label: 'Diary Wellness Trackers & Trends',
    description: 'Show mood/energy sliders, prompt deck, charts, and 28-day heatmap inside Diary.',
  },
  {
    key: 'extra_modules',
    label: 'Additional Enabled Modules',
    description: 'Show extra modules you turn on (Kitchen, Time Suite, Goals, Habits, Projects, Finance, etc.) in the sidebar.',
  },
  {
    key: 'studios_and_lab',
    label: 'Creative Studios, PDF Studio & Laboratory',
    description: 'Enable specialized workspaces like PDF Studio, Scanner, Spreadsheets, Presentations, and Lab Management.',
  },
  {
    key: 'automations',
    label: 'Local Automation Engine',
    description: 'Enable When → If → Then no-code automation rules.',
  },
  {
    key: 'smart_home',
    label: 'Home Assistant Smart Home',
    description: 'Enable the Smart Home control center and dashboard widgets.',
  },
  {
    key: 'ai_assistant',
    label: 'Local / BYOK AI Assistant',
    description: 'Enable optional local Ollama or bring-your-own-key AI assistance.',
  },
  {
    key: 'music',
    label: 'Navidrome Music Player',
    description: 'Show the integrated self-hosted Navidrome Music Player and persistent mini-player in Simple Mode.',
  },
] as const;

export function isSimpleMode(settings: Pick<AppSettings, 'interfaceMode'> | null | undefined): boolean {
  return settings?.interfaceMode === 'simple';
}

export function enableSmartHomeNavigation(settings: AppSettings): Partial<AppSettings> {
  return {
    enabledModules: { ...settings.enabledModules, smart_home: true },
    simpleModeOverrides: { ...settings.simpleModeOverrides, smart_home: true },
    hiddenSidebarViews: settings.hiddenSidebarViews.filter(view => view !== 'smart_home'),
  };
}

export function isSmartHomeInNavigation(settings: AppSettings): boolean {
  return settings.enabledModules.smart_home !== false &&
    !settings.hiddenSidebarViews.includes('smart_home') &&
    isViewVisibleInInterfaceMode(settings, 'smart_home');
}

export function hasAdvancedFeature(
  settings: Pick<AppSettings, 'interfaceMode' | 'simpleModeOverrides' | 'carryForwardTasksInSimpleMode'> | null | undefined,
  feature: AdvancedFeatureKey
): boolean {
  if (!settings || settings.interfaceMode !== 'simple') return true;
  if (feature === 'task_carry_forward' && settings.carryForwardTasksInSimpleMode) return true;
  return Boolean(settings.simpleModeOverrides?.[feature]);
}

export function shouldCarryForwardTasks(
  settings: Pick<AppSettings, 'interfaceMode' | 'autoCarryOverTasks' | 'carryForwardTasksInSimpleMode' | 'simpleModeOverrides'> | null | undefined
): boolean {
  if (!settings) return false;
  if (settings.interfaceMode === 'simple') {
    return Boolean(settings.carryForwardTasksInSimpleMode || settings.simpleModeOverrides?.task_carry_forward);
  }
  return Boolean(settings.autoCarryOverTasks);
}

const STUDIO_AND_LAB_VIEWS = new Set<NavView>([
  'lab',
  'calculator',
  'spreadsheets',
  'presentations',
  'projects',
  'game_dev',
  'book_writing',
  'kanban',
  'whiteboard',
  'code_studio',
  'photo_studio',
  'scanner',
  'pdf_studio',
  'files',
  'digital_planner',
]);

export function isViewVisibleInInterfaceMode(
  settings: AppSettings,
  view: NavView,
  moduleId?: ModuleId
): boolean {
  if (view === 'settings' || view === 'trash') return true;
  if (view === 'shared') {
    return Boolean(
      settings.interfaceMode !== 'simple' ||
        settings.signedInUserId ||
        (settings.familyProfiles?.length ?? 0) > 1
    );
  }
  if (!isSimpleMode(settings)) return true;

  if (SIMPLE_MODE_CORE_VIEWS.includes(view)) return true;
  if (view === 'automations') return hasAdvancedFeature(settings, 'automations');
  if (view === 'smart_home') return hasAdvancedFeature(settings, 'smart_home') || Boolean(settings.homeAssistantConfig?.enabled);
  if (view === 'ai_assistant') return hasAdvancedFeature(settings, 'ai_assistant') && Boolean(settings.aiEnabled);
  if (view === 'music') return hasAdvancedFeature(settings, 'music') || Boolean(settings.musicConfig?.servers?.length);
  if (STUDIO_AND_LAB_VIEWS.has(view)) {
    return hasAdvancedFeature(settings, 'studios_and_lab') && (!moduleId || settings.enabledModules[moduleId] !== false);
  }
  // Allow other user-enabled modules if user explicitly opted into extra_modules in Simple Mode
  if (hasAdvancedFeature(settings, 'extra_modules')) {
    return !moduleId || settings.enabledModules[moduleId] !== false;
  }
  return false;
}
