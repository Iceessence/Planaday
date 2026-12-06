// Prompt 2.4 (UX-24-E1, UX-24-D2): settings editors that are larger than one control, owned by their modules.
//
// Each was a "Tab Settings" drawer inside its module. The editor now lives here, shown on the module's settings page
// in the Settings Center and, when a user exposes it, inside the module (ModuleSettingsAccess). It is one component in
// both places, writing the same stored values.

import { lazyWithPreload, type PreloadableComponent } from '../../Common/lazyWithPreload';

type Panel = PreloadableComponent<object>;

export const MODULE_SETTINGS_PANELS: Record<string, Panel> = {};

export function registerModuleSettingsPanel(id: string, panel: Panel): void {
  MODULE_SETTINGS_PANELS[id] = panel;
}

/** Loads a panel's code ahead of its page (used while its module is open, when that code is usually loaded already). */
export function preloadModuleSettingsPanel(id: string): void {
  void MODULE_SETTINGS_PANELS[id]?.preload();
}

registerModuleSettingsPanel('today', lazyWithPreload(() => import('../../../modules/plan/settings/TodaySettings')));
registerModuleSettingsPanel('calendar', lazyWithPreload(() => import('../../../modules/plan/settings/CalendarSettings')));
registerModuleSettingsPanel('task_calendar', lazyWithPreload(() => import('../../../modules/plan/settings/TaskCalendarSettings')));
registerModuleSettingsPanel('time_suite', lazyWithPreload(() => import('../../../modules/time/TimeSuiteSettings')));
registerModuleSettingsPanel('diary', lazyWithPreload(() => import('../../../modules/mind/DiarySettings')));
registerModuleSettingsPanel('quick_glance', lazyWithPreload(() => import('../../../modules/plan/settings/QuickGlanceSettings')));
