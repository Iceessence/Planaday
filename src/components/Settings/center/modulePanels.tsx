// Prompt 2.4 (UX-24-E1, UX-24-D2): settings editors that are larger than one control, owned by their modules.
//
// Each was a "Tab Settings" drawer inside its module. The editor now lives here, shown on the module's settings page
// in the Settings Center and, when a user exposes it, inside the module (ModuleSettingsAccess). It is one component in
// both places, writing the same stored values.

import React, { lazy } from 'react';

type Panel = React.LazyExoticComponent<React.ComponentType>;

export const MODULE_SETTINGS_PANELS: Record<string, Panel> = {};

export function registerModuleSettingsPanel(id: string, panel: Panel): void {
  MODULE_SETTINGS_PANELS[id] = panel;
}

registerModuleSettingsPanel('today', lazy(() => import('../../../modules/plan/settings/TodaySettings')));
registerModuleSettingsPanel('calendar', lazy(() => import('../../../modules/plan/settings/CalendarSettings')));
registerModuleSettingsPanel('task_calendar', lazy(() => import('../../../modules/plan/settings/TaskCalendarSettings')));
registerModuleSettingsPanel('time_suite', lazy(() => import('../../../modules/time/TimeSuiteSettings')));
registerModuleSettingsPanel('diary', lazy(() => import('../../../modules/mind/DiarySettings')));
registerModuleSettingsPanel('quick_glance', lazy(() => import('../../../modules/plan/settings/QuickGlanceSettings')));
