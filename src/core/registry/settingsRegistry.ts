// Prompt 2.4 (UX-24-C1, UX-24-C4, UX-24-D2–D5, UX-24-E1): the settings registry.
//
// Every setting has one stable ID and one stored value. A definition knows how to read and write that value, so the
// Settings Center, a module's settings page and any copy a user exposes inside a module all change the same field:
// there is no second copy to drift. Settings stay registered (and searchable) when a module hides them.
//
// Settings whose editor is a larger panel (calendar layers, theme designer, music audio) are registered as `panel`
// entries that open that panel; they are still searchable and deep-linkable.

import { createDefaultSettings, DEFAULT_MODULE_PREFS, type DeviceLocalPrefs } from '../db';
import type { AppSettings, CalendarViewPrefs, ModuleCustomizationPrefs, NavView } from '../types';
import type { PresentationModeId } from '../presentationMode';
import type { LayoutModuleId } from '../layout/layoutModules';
import type { SettingsTabId } from '../settingsCategories';
import type { CenterCategoryId } from './settingsCenterCategories';
import { ALARM_RING_MINUTES, isAlarmRingMinutes } from '../../../server/alarmOccurrenceState.js';

export const ALARM_RING_DURATION_OPTIONS = ALARM_RING_MINUTES.map(minutes => ({
  value: minutes,
  label: minutes === 0 ? 'Until dismissed' : minutes === 1 ? '1 minute' : `${minutes} minutes`,
}));

/** Where a setting's value applies. Matches existing behavior; nothing here changes how a value is stored. */
export type SettingScope =
  | 'installation' // application-wide on this installation (all workspaces); included in backups by category
  | 'device'       // this device only, never synced or restored onto another device
  | 'workspace'
  | 'profile'
  | 'presentation' // this device, per presentation mode
  | 'module';       // this device, per module and presentation

export const SETTING_SCOPE_LABELS: Record<SettingScope, string> = {
  installation: 'Whole app on this installation',
  device: 'This device only',
  workspace: 'Current workspace',
  profile: 'Current profile',
  presentation: 'This device, per layout',
  module: 'This device, per module layout',
};

export type SettingPlatform = 'android' | 'windows' | 'web';

export type SettingOption = { value: string | number; label: string };

export type SettingControl =
  | { kind: 'toggle' }
  | { kind: 'select'; options: readonly SettingOption[] }
  | { kind: 'number'; min: number; max: number; step?: number; unit?: string }
  | { kind: 'text'; maxLength: number; placeholder?: string }
  | { kind: 'time' }
  | { kind: 'panel'; panel: SettingPanelRef };

export type SettingPanelRef =
  | { tab: SettingsTabId; anchorId?: string }
  | { modulePanel: string }
  /** A section of a Settings Center page (Prompt 2.4: the Game Menu and Computer options). */
  | { center: CenterCategoryId };

/** Where a user may expose a setting inside its module (UX-24-F3). */
export type SettingPlacement = 'module_sheet' | 'module_section' | 'module_header';

export interface SettingWrite {
  settings?: Partial<AppSettings>;
  device?: Partial<DeviceLocalPrefs>;
}

export interface SettingDefinition {
  id: string;
  module: LayoutModuleId | 'app';
  category: CenterCategoryId;
  label: string;
  description: string;
  control: SettingControl;
  scope: SettingScope;
  platforms?: readonly SettingPlatform[];
  modes?: readonly PresentationModeId[];
  /** Requires a signed-in owner (server administration); the action itself still checks on the server. */
  permission?: 'owner';
  /** IDs of settings this one only matters with (shown as a note; never silently changed). */
  dependsOn?: readonly string[];
  /** Other modules whose settings page lists this setting as related (it still has one owner and one value). */
  alsoIn?: readonly LayoutModuleId[];
  /** The module panel that also edits this value; its settings page shows the panel instead of a second control. */
  inPanel?: string;
  /**
   * Prompt 2.4.1: the stored fields this setting reads and writes, as `settings.<path>` or `device.<path>`. The registry
   * helpers fill it; a panel's fields are listed in settingsCoverage.ts. One stored field has one binding.
   */
  binding?: readonly string[];
  /** Whether a user may show this setting inside its module. */
  localExposure: boolean;
  placements: readonly SettingPlacement[];
  keywords: readonly string[];
  read?: (settings: AppSettings, device: DeviceLocalPrefs) => unknown;
  write?: (value: unknown, settings: AppSettings, device: DeviceLocalPrefs) => SettingWrite;
}

// ── helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const toggle = { kind: 'toggle' } as const;
const select = (...options: Array<[string | number, string]>): SettingControl => ({ kind: 'select', options: options.map(([value, label]) => ({ value, label })) });
const num = (min: number, max: number, step = 1, unit?: string): SettingControl => ({ kind: 'number', min, max, step, ...(unit ? { unit } : {}) });
const text = (maxLength: number, placeholder?: string): SettingControl => ({ kind: 'text', maxLength, ...(placeholder ? { placeholder } : {}) });
const time = { kind: 'time' } as const;
const SHEET: readonly SettingPlacement[] = ['module_sheet', 'module_section'];

type Meta = Omit<SettingDefinition, 'id' | 'module' | 'category' | 'label' | 'description' | 'control' | 'read' | 'write' | 'scope' | 'localExposure' | 'placements' | 'keywords'>
  & Partial<Pick<SettingDefinition, 'scope' | 'localExposure' | 'placements' | 'keywords'>>;

/** A ModuleCustomizationPrefs field (module defaults and display options). */
function mp<K extends keyof ModuleCustomizationPrefs>(
  id: string, module: LayoutModuleId, key: K, label: string, description: string, control: SettingControl, keywords: string[], meta: Meta = {},
): SettingDefinition {
  return {
    id, module, category: 'module_settings', label, description, control, keywords,
    scope: 'installation', localExposure: true, placements: SHEET, binding: [`settings.modulePrefs.${String(key)}`], ...meta,
    read: settings => settings.modulePrefs?.[key] ?? DEFAULT_MODULE_PREFS[key],
    write: (value, settings) => ({ settings: { modulePrefs: { ...DEFAULT_MODULE_PREFS, ...settings.modulePrefs, [key]: value } } }),
  };
}

type TopKey = Extract<{ [K in keyof AppSettings]-?: AppSettings[K] extends string | number | boolean | undefined | null ? K : never }[keyof AppSettings], keyof AppSettings>;

/** A top-level AppSettings field holding a simple value. */
function app<K extends TopKey>(
  id: string, module: LayoutModuleId | 'app', category: CenterCategoryId, key: K, label: string, description: string,
  control: SettingControl, keywords: string[], meta: Meta = {},
): SettingDefinition {
  return {
    id, module, category, label, description, control, keywords,
    scope: 'installation', localExposure: module !== 'app', placements: module !== 'app' ? SHEET : [], binding: [`settings.${String(key)}`], ...meta,
    read: settings => settings[key] ?? (defaults()[key] as unknown),
    write: value => ({ settings: { [key]: value } as Partial<AppSettings> }),
  };
}

/** A calendarPrefs field. */
function cal<K extends keyof CalendarViewPrefs>(
  id: string, key: K, label: string, description: string, control: SettingControl, keywords: string[], meta: Meta = {},
): SettingDefinition {
  return {
    id, module: 'calendar', category: 'module_settings', label, description, control, keywords,
    scope: 'installation', localExposure: true, placements: SHEET, binding: [`settings.calendarPrefs.${String(key)}`], ...meta,
    read: settings => settings.calendarPrefs?.[key] ?? defaults().calendarPrefs?.[key],
    write: (value, settings) => ({ settings: { calendarPrefs: { ...defaults().calendarPrefs!, ...settings.calendarPrefs, [key]: value } } }),
  };
}

/** A setting edited by a larger panel. */
function panelSetting(
  id: string, module: LayoutModuleId | 'app', category: CenterCategoryId, label: string, description: string,
  panel: SettingPanelRef, keywords: string[], meta: Meta = {},
): SettingDefinition {
  return {
    id, module, category, label, description, control: { kind: 'panel', panel }, keywords,
    scope: 'installation', localExposure: module !== 'app' && 'modulePanel' in panel, placements: module !== 'app' && 'modulePanel' in panel ? SHEET : [], ...meta,
  };
}

let cachedDefaults: AppSettings | null = null;
function defaults(): AppSettings {
  cachedDefaults ??= createDefaultSettings();
  return cachedDefaults;
}

const START_VIEWS: Array<[NavView, string]> = [
  ['today', 'Today'], ['quick_glance', 'Quick Glance'], ['home', 'Home'], ['calendar', 'Calendar'], ['tasks', 'Tasks'],
  ['chores', 'Chores'], ['notes', 'Notes'], ['music', 'Music'], ['clock', 'Clock & Alarms'], ['all_in_one', 'All-in-One'],
];
const CLICK_ACTIONS: Array<[string, string]> = [['edit_title', 'Edit the title'], ['open_details', 'Open details'], ['toggle_done', 'Mark done']];

// ── the registry ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const SETTINGS_REGISTRY: readonly SettingDefinition[] = [
  // General
  app('general.startupView', 'app', 'general', 'startupView', 'Start page', 'The screen Planaday opens on.', select(...START_VIEWS), ['startup', 'home screen', 'open on', 'first screen']),
  app('general.creationMode', 'app', 'general', 'creationMode', 'Detail when creating', 'How many fields new tasks, chores and events ask for at first.', select(['simple', 'Few fields'], ['standard', 'Standard'], ['advanced', 'Every field']), ['creation', 'new item', 'form', 'fields']),
  app('general.timeFormat', 'app', 'general', 'timeFormat', 'Clock format', '12-hour or 24-hour times everywhere.', select(['12h', '12-hour'], ['24h', '24-hour']), ['12h', '24h', 'clock', 'time format']),
  app('general.weekStartsOn', 'app', 'general', 'weekStartsOn', 'Week starts on', 'The first day in weeks, months and the year view.', select([0, 'Sunday'], [1, 'Monday']), ['week start', 'monday', 'sunday']),
  app('general.dayBoundaryHour', 'app', 'general', 'dayBoundaryHour', 'Day boundary', 'When “today” rolls over; later than midnight keeps late nights on the same day.', select([0, 'Midnight'], [1, '1 AM'], [2, '2 AM'], [3, '3 AM'], [4, '4 AM'], [5, '5 AM'], [6, '6 AM']), ['rollover', 'night owl', 'day boundary', 'midnight']),
  app('general.locale', 'app', 'general', 'locale', 'Region format', 'How dates and numbers are written.', select(['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['en-CA', 'English (Canada)'], ['en-AU', 'English (Australia)'], ['de-DE', 'Deutsch'], ['fr-FR', 'Français'], ['es-ES', 'Español']), ['locale', 'region', 'language', 'date format']),
  app('general.showWeekends', 'app', 'general', 'showWeekends', 'Show weekends', 'Show Saturday and Sunday in week layouts.', toggle, ['weekend', 'saturday', 'sunday']),
  app('general.dailyCapacityHours', 'app', 'general', 'dailyCapacityHours', 'Daily capacity', 'Hours of planned work a day can hold before it is marked overloaded.', num(1, 18, 0.5, 'hours'), ['capacity', 'workload', 'overloaded']),
  app('general.weatherUnit', 'today', 'module_settings', 'weatherUnit', 'Temperature unit', 'Fahrenheit or Celsius for weather.', select(['F', 'Fahrenheit'], ['C', 'Celsius']), ['weather', 'temperature', 'celsius', 'fahrenheit']),

  // Appearance (the theme designer remains the editor for themes; these are the simple choices)
  app('appearance.colorScheme', 'app', 'appearance', 'colorScheme', 'Light or dark', 'Follow the system, or always light or dark.', select(['system', 'Follow system'], ['light', 'Light'], ['dark', 'Dark']), ['dark mode', 'light mode', 'theme', 'night']),
  app('appearance.cardRadius', 'app', 'appearance', 'cardRadius', 'Corner style', 'How rounded cards and buttons are.', select(['sharp', 'Sharp'], ['soft', 'Soft'], ['cozy', 'Cozy']), ['corners', 'rounded', 'radius']),
  app('appearance.iconPack', 'app', 'appearance', 'iconPack', 'Icon style', 'Line, filled or emoji icons.', select(['line', 'Line'], ['filled', 'Filled'], ['emoji', 'Emoji']), ['icons', 'emoji']),
  app('appearance.fontPairing', 'app', 'appearance', 'fontPairing', 'Fonts', 'The pair of fonts used for headings and text.', select(['editorial-serif', 'Editorial serif and sans'], ['neo-grotesk', 'Modern grotesk'], ['friendly-rounded', 'Friendly rounded'], ['cozy-handwritten', 'Handwritten headings'], ['crisp-monospace', 'Monospace']), ['font', 'typeface', 'typography'], { alsoIn: ['notes', 'diary'] }),
  app('appearance.paperMaterial', 'app', 'appearance', 'paperMaterial', 'Paper', 'The paper behind pages.', select(['warm-cream', 'Warm cream'], ['dot-grid-5mm', '5 mm dot grid'], ['kraft', 'Kraft'], ['charcoal-dot', 'Charcoal dot grid'], ['graph', 'Graph'], ['college-ruled', 'College ruled'], ['wide-ruled', 'Wide ruled'], ['blank', 'Blank']), ['paper', 'texture', 'background'], { alsoIn: ['notes', 'digital_planner'] }),
  app('appearance.paperGrain', 'app', 'appearance', 'paperGrain', 'Paper grain', 'A subtle paper texture behind pages.', toggle, ['paper', 'texture', 'grain']),
  app('appearance.plannerTitle', 'app', 'appearance', 'plannerTitle', 'App title', 'The name shown in the header, the window title and the Game Menu.', text(40, 'Planaday'), ['title', 'app name', 'planner name']),
  // Presentation shells (Prompt 2.4): stored per device and layout context, edited on the Presentation modes page.
  panelSetting('layout.gameMenu', 'app', 'presentation_modes', 'Game Menu options', 'Tile arrangement and size, labels, accent, favorites, quick actions, live summaries, animations and game controller.', { center: 'presentation_modes' }, ['game menu', 'tiles', 'favorites', 'quick actions', 'controller', 'gamepad', 'orientation', 'accent', 'menu'], { scope: 'presentation' }),
  panelSetting('layout.computer', 'app', 'presentation_modes', 'Computer options', 'Sidebar side and width, pinned modules, tabs, inspector, status bar, density and the page that opens at start.', { center: 'presentation_modes' }, ['computer', 'desktop', 'sidebar', 'tabs', 'inspector', 'status bar', 'pinned', 'panes', 'landing page', 'focus mode'], { scope: 'presentation' }),
  panelSetting('appearance.theme', 'app', 'appearance', 'Theme designer', 'Theme presets, custom colors, paper and fonts.', { tab: 'theme' }, ['theme', 'colors', 'accent', 'paper', 'fonts', 'branding']),
  panelSetting('appearance.eventCategories', 'app', 'appearance', 'Event categories', 'Names and colors of event categories.', { tab: 'theme', anchorId: 'dp-settings-categories' }, ['categories', 'event colors', 'labels']),

  // Accessibility
  app('accessibility.fontSizePx', 'app', 'accessibility', 'fontSizePx', 'Text size', 'Base text size for the whole app.', num(12, 24, 1, 'px'), ['text size', 'font size', 'large text', 'bigger text']),
  app('accessibility.lineHeight', 'app', 'accessibility', 'lineHeight', 'Line spacing', 'Space between lines of text.', num(1.3, 1.9, 0.05), ['line height', 'spacing', 'readability'], { alsoIn: ['notes'] }),
  app('accessibility.uiScalePct', 'app', 'accessibility', 'uiScalePct', 'Interface scale', 'Scale every control and page.', num(80, 130, 5, '%'), ['zoom', 'scale', 'bigger', 'smaller']),
  app('accessibility.contrastLevel', 'app', 'accessibility', 'contrastLevel', 'Contrast', 'Standard (AA) or higher (AAA) text contrast.', select(['AA', 'Standard (AA)'], ['AAA', 'High (AAA)']), ['contrast', 'aaa', 'readability', 'low vision']),
  app('accessibility.reducedMotion', 'app', 'accessibility', 'reducedMotion', 'Reduce motion', 'Turn off animations and moving transitions.', toggle, ['motion', 'animation', 'vestibular', 'reduce motion']),
  app('accessibility.hapticsEnabled', 'app', 'accessibility', 'hapticsEnabled', 'Haptic feedback', 'Short vibrations when you complete or toggle things.', toggle, ['haptics', 'vibration', 'touch feedback'], { platforms: ['android'] }),
  app('accessibility.rtl', 'app', 'accessibility', 'rtl', 'Right-to-left layout', 'Mirror the layout for right-to-left languages.', toggle, ['rtl', 'right to left', 'arabic', 'hebrew']),
  app('accessibility.density', 'app', 'accessibility', 'density', 'Density', 'How much space surrounds controls.', select(['airy', 'Airy'], ['comfortable', 'Comfortable'], ['compact', 'Compact']), ['density', 'compact', 'spacing', 'touch targets']),

  // Performance
  app('performance.lowEnergyMode', 'app', 'performance', 'lowEnergyMode', 'Low-energy mode', 'Fewer live updates and effects to save battery.', toggle, ['battery', 'low energy', 'power saving']),
  app('performance.bookSpineShadow', 'app', 'performance', 'bookSpineShadow', 'Book spine shadow', 'The shadow down the middle of open-book pages.', toggle, ['shadow', 'effects', 'book']),

  // Today
  mp('today.sections.kpis', 'today', 'todayShowKpis', 'Day summary numbers', 'Tasks done, focus time and other numbers at the top of Today.', toggle, ['kpi', 'summary', 'stats'], { inPanel: 'today' }),
  mp('today.sections.quickAdd', 'today', 'todayShowQuickAdd', 'Quick add', 'The quick add field on Today.', toggle, ['quick add', 'capture'], { inPanel: 'today' }),
  mp('today.sections.freeTime', 'today', 'todayShowFreeTime', 'Free time', 'Free time left in the day.', toggle, ['free time', 'available time'], { inPanel: 'today' }),
  mp('today.sections.top3', 'today', 'todayShowTop3', 'Top three', 'The day’s three most important tasks.', toggle, ['top 3', 'priorities', 'mit'], { inPanel: 'today' }),
  mp('today.sections.checklist', 'today', 'todayShowChecklist', 'Checklist', 'The day checklist.', toggle, ['checklist'], { inPanel: 'today' }),
  mp('today.sections.notes', 'today', 'todayShowNotes', 'Daily notes', 'Notes for the day.', toggle, ['notes', 'daily notes', 'journal'], { inPanel: 'today' }),
  mp('today.sections.tonight', 'today', 'todayShowTonight', 'Tonight', 'The evening plan.', toggle, ['tonight', 'evening'], { inPanel: 'today' }),
  mp('today.sections.gratitude', 'today', 'todayShowGratitude', 'Gratitude', 'The gratitude prompt.', toggle, ['gratitude', 'thankful'], { inPanel: 'today' }),
  mp('today.sections.facts', 'today', 'todayShowFacts', 'Daily fact', 'A short fact of the day.', toggle, ['facts', 'trivia'], { inPanel: 'today' }),
  app('today.upcomingDays', 'today', 'module_settings', 'todayUpcomingDays', 'Upcoming days', 'How many days ahead Today’s upcoming list looks.', num(1, 14, 1, 'days'), ['upcoming', 'look ahead'], { inPanel: 'today' }),
  app('today.compact', 'today', 'module_settings', 'todayCompactMode', 'Compact Today', 'Tighter spacing on Today.', toggle, ['compact', 'dense'], { inPanel: 'today' }),
  app('today.dailyNotesMode', 'today', 'module_settings', 'dailyNotesMode', 'Daily notes', 'Keep daily notes in the diary, as independent notes, or both.', select(['journal', 'In the diary'], ['independent', 'Independent notes'], ['both', 'Both']), ['daily notes', 'journal', 'diary']),
  app('today.weather', 'today', 'module_settings', 'weatherEnabled', 'Weather', 'Show the weather card on Today.', toggle, ['weather', 'forecast'], { inPanel: 'today' }),
  app('today.openBook', 'today', 'module_settings', 'openBookLayout', 'Open-book spread', 'Show Today as a two-page spread on wide screens.', toggle, ['open book', 'spread', 'two pages'], { inPanel: 'today' }),
  panelSetting('today.panel', 'today', 'module_settings', 'Today layout and widgets', 'Widgets, sections and their order on Today.', { modulePanel: 'today' }, ['widgets', 'sections', 'order', 'spread']),

  // Tasks
  mp('tasks.defaults.priority', 'tasks', 'defaultTaskPriority', 'Default priority', 'Priority for new tasks.', select(['none', 'None'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']), ['priority', 'default priority']),
  mp('tasks.defaults.estimate', 'tasks', 'defaultTaskEstimateMin', 'Default duration', 'Estimated minutes for new tasks.', num(5, 480, 5, 'min'), ['duration', 'estimate', 'minutes', 'default task duration']),
  mp('tasks.display.estimates', 'tasks', 'showTaskEstimates', 'Show durations', 'Show estimated minutes on task cards.', toggle, ['estimate', 'duration']),
  mp('tasks.display.subtaskProgress', 'tasks', 'showSubtaskProgress', 'Show subtask progress', 'Show how many subtasks are done.', toggle, ['subtasks', 'progress']),
  mp('tasks.display.compactCards', 'tasks', 'compactTaskCards', 'Compact task cards', 'Smaller task cards.', toggle, ['compact', 'dense']),
  mp('tasks.titleClick', 'tasks', 'taskTitleClickAction', 'Tapping a task title', 'What happens when you tap a task’s title.', select(...CLICK_ACTIONS), ['click', 'tap', 'title']),
  app('tasks.autoCarryOver', 'tasks', 'module_settings', 'autoCarryOverTasks', 'Carry unfinished tasks forward', 'Move unfinished dated tasks to today.', toggle, ['carry over', 'carry forward', 'overdue', 'rollover']),
  app('tasks.carryForwardSimple', 'tasks', 'module_settings', 'carryForwardTasksInSimpleMode', 'Carry forward in Simple', 'Carry tasks forward when Tasks uses the Simple layout.', toggle, ['carry forward', 'simple'], { dependsOn: ['tasks.autoCarryOver'] }),

  // Calendar
  cal('calendar.defaults.eventDuration', 'defaultEventDurationMin', 'Default event length', 'Length of new events.', num(5, 480, 5, 'min'), ['event duration', 'default calendar event duration'], { inPanel: 'calendar' }),
  cal('calendar.grid.interval', 'intervalMin', 'Time grid interval', 'Minutes between time slots.', select([5, '5 min'], [10, '10 min'], [15, '15 min'], [20, '20 min'], [30, '30 min'], [60, '1 hour']), ['grid', 'interval', 'slot'], { inPanel: 'calendar' }),
  cal('calendar.grid.startHour', 'visibleStartHour', 'Day starts at', 'First hour shown in day and week.', num(0, 23, 1, 'h'), ['visible hours', 'start hour'], { inPanel: 'calendar' }),
  cal('calendar.grid.endHour', 'visibleEndHour', 'Day ends at', 'Last hour shown in day and week.', num(1, 24, 1, 'h'), ['visible hours', 'end hour'], { inPanel: 'calendar' }),
  cal('calendar.display.weekNumbers', 'showWeekNumbers', 'Week numbers', 'Show week numbers.', toggle, ['week numbers', 'iso week'], { inPanel: 'calendar' }),
  cal('calendar.display.taskPills', 'showTaskPills', 'Show tasks', 'Show dated tasks on the calendar.', toggle, ['tasks on calendar'], { inPanel: 'calendar' }),
  cal('calendar.display.chorePills', 'showChorePills', 'Show chores', 'Show due chores on the calendar.', toggle, ['chores on calendar'], { inPanel: 'calendar' }),
  cal('calendar.display.compactHeader', 'compactHeader', 'Compact header', 'A shorter calendar header.', toggle, ['compact', 'header'], { inPanel: 'calendar' }),
  cal('calendar.overlap', 'overlapPolicy', 'Overlapping events', 'How events that overlap are drawn.', select(['side_by_side', 'Side by side'], ['stack', 'Stacked'], ['condensed', 'Condensed'], ['allow', 'Overlap'], ['warn', 'Warn'], ['prevent', 'Prevent']), ['overlap', 'conflict'], { inPanel: 'calendar' }),
  cal('calendar.scroll.vertical', 'verticalScrollMode', 'Vertical scrolling', 'Show the whole day on the page, or scroll inside a shorter box.', select(['full_page', 'Whole calendar on the page'], ['inner_scroll', 'Scroll inside a box']), ['scroll', 'vertical', 'inner scroll'], { inPanel: 'calendar' }),
  cal('calendar.scroll.horizontal', 'horizontalScrollMode', 'Horizontal scrolling', 'Scroll wide weeks sideways, or fit every day on screen.', select(['scroll', 'Scroll sideways'], ['fit', 'Fit to screen']), ['scroll', 'horizontal', 'fit'], { inPanel: 'calendar' }),
  cal('calendar.grid.major', 'showMajorGrid', 'Hour lines', 'Show the stronger lines at each major interval.', toggle, ['grid', 'major lines', 'hour lines'], { inPanel: 'calendar' }),
  cal('calendar.grid.minor', 'showMinorGrid', 'Slot lines', 'Show the lighter lines between major intervals.', toggle, ['grid', 'minor lines', 'slot lines'], { inPanel: 'calendar' }),
  cal('calendar.grid.majorInterval', 'majorGridIntervalMin', 'Major line interval', 'Minutes between the stronger grid lines.', select([30, '30 min'], [60, '1 hour'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours']), ['grid', 'major interval']),
  cal('calendar.grid.lineStyle', 'gridLineStyle', 'Grid line style', 'Solid or dashed grid lines.', select(['solid', 'Solid'], ['dashed', 'Dashed']), ['grid', 'dashed', 'solid', 'line style'], { inPanel: 'calendar' }),
  cal('calendar.grid.thickness', 'gridThicknessPx', 'Grid line thickness', 'Thickness of the grid lines.', num(1, 3, 1, 'px'), ['grid', 'thickness', 'line width'], { inPanel: 'calendar' }),
  cal('calendar.grid.opacity', 'gridOpacity', 'Grid line strength', 'How strongly the grid lines show (0.2 to 1).', num(0.2, 1, 0.05), ['grid', 'opacity', 'contrast'], { inPanel: 'calendar' }),
  cal('calendar.text.adaptive', 'adaptiveText', 'Adaptive text', 'Fit event text to the space available.', toggle, ['adaptive text', 'font size', 'text size'], { inPanel: 'calendar' }),
  cal('calendar.display.dayWidth', 'dayMinWidthPx', 'Day column width', 'The narrowest a day column gets before the week scrolls.', num(90, 260, 5, 'px'), ['column width', 'day width'], { inPanel: 'calendar' }),
  app('calendar.dateClick', 'calendar', 'module_settings', 'calendarDateClickAction', 'Tapping a date', 'Open the day, or preview it.', select(['open_day', 'Open the day'], ['preview', 'Preview']), ['date click', 'tap date']),
  panelSetting('calendar.panel', 'calendar', 'module_settings', 'Calendars, grid and colors', 'Calendar layers, grid lines, colors and text size.', { modulePanel: 'calendar' }, ['calendar layers', 'grid', 'colors', 'lines']),

  // Task calendar
  app('task_calendar.endTime', 'task_calendar', 'module_settings', 'preferredDailyEndTime', 'Preferred end of day', 'Latest time to schedule tasks.', time, ['end time', 'stop work'], { inPanel: 'task_calendar' }),
  app('task_calendar.pastEnd', 'task_calendar', 'module_settings', 'allowSchedulePastEndTime', 'Allow scheduling past end of day', 'Let tasks be scheduled after the preferred end time.', toggle, ['overtime', 'past end'], { inPanel: 'task_calendar' }),
  panelSetting('task_calendar.panel', 'task_calendar', 'module_settings', 'Scheduling contexts', 'Work hours, lab hours and other contexts tasks are scheduled into.', { modulePanel: 'task_calendar' }, ['contexts', 'work hours', 'time blocks']),

  // Chores (Prompt 2.4-F1: centralized multi-unit repeat & global snooze defaults; single stored values). 2.4.1A11: the
  // values live in settings.modulePrefs for the whole installation, so they declare that scope; per-workspace defaults are MF2.
  {
    id: 'chores.defaults.recurrence', binding: ['settings.modulePrefs.defaultChoreIntervalValue', 'settings.modulePrefs.defaultChoreIntervalDays'], module: 'chores', category: 'module_settings', label: 'Default repeat amount',
    description: 'Positive repeat count for new chores (paired with Default repeat unit).',
    control: num(1, 3650, 1), scope: 'installation', localExposure: true, placements: SHEET,
    keywords: ['recurrence', 'interval', 'repeat', 'default recurrence', 'chores scheduling'],
    read: settings => settings.modulePrefs?.defaultChoreIntervalValue ?? settings.modulePrefs?.defaultChoreIntervalDays ?? 7,
    write: (value, settings) => {
      const unit = settings.modulePrefs?.defaultChoreIntervalUnit ?? 'days';
      const maxByUnit = unit === 'years' ? 10 : unit === 'months' ? 120 : unit === 'weeks' ? 520 : 3650;
      const n = Math.max(1, Math.min(maxByUnit, Math.round(Number(value) || 1)));
      const nextDays = unit === 'days' ? n : unit === 'weeks' ? Math.min(3650, n * 7) : (settings.modulePrefs?.defaultChoreIntervalDays ?? 7);
      return { settings: { modulePrefs: { ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}), defaultChoreIntervalValue: n, defaultChoreIntervalUnit: unit, defaultChoreIntervalDays: nextDays } } };
    },
  },
  {
    id: 'chores.defaults.recurrenceUnit', binding: ['settings.modulePrefs.defaultChoreIntervalUnit'], module: 'chores', category: 'module_settings', label: 'Default repeat unit',
    description: 'Calendar unit for new chores (days, weeks, months or years — exact calendar math, never approximated).',
    control: select(['days', 'Days'], ['weeks', 'Weeks'], ['months', 'Months'], ['years', 'Years']),
    scope: 'installation', localExposure: true, placements: SHEET,
    keywords: ['recurrence', 'unit', 'days', 'weeks', 'months', 'years', 'repeat'],
    read: settings => settings.modulePrefs?.defaultChoreIntervalUnit ?? 'days',
    write: (value, settings) => {
      const unit = (value === 'weeks' || value === 'months' || value === 'years' ? value : 'days') as 'days' | 'weeks' | 'months' | 'years';
      const maxByUnit = unit === 'years' ? 10 : unit === 'months' ? 120 : unit === 'weeks' ? 520 : 3650;
      const curVal = settings.modulePrefs?.defaultChoreIntervalValue ?? settings.modulePrefs?.defaultChoreIntervalDays ?? 7;
      const clampedVal = Math.max(1, Math.min(maxByUnit, Math.round(curVal)));
      const nextDays = unit === 'days' ? clampedVal : unit === 'weeks' ? Math.min(3650, clampedVal * 7) : (settings.modulePrefs?.defaultChoreIntervalDays ?? 7);
      return { settings: { modulePrefs: { ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}), defaultChoreIntervalValue: clampedVal, defaultChoreIntervalUnit: unit, defaultChoreIntervalDays: nextDays } } };
    },
  },
  {
    id: 'chores.defaults.snoozeValue', binding: ['settings.modulePrefs.defaultChoreSnoozeValue'], module: 'chores', category: 'module_settings', label: 'Default snooze amount',
    description: 'Global default quick-snooze length for chores set to follow the global default (existing default: 2 days).',
    control: num(1, 3650, 1), scope: 'installation', localExposure: true, placements: SHEET,
    keywords: ['snooze', 'defer', 'postpone', 'default snooze', 'chores snooze'],
    read: settings => settings.modulePrefs?.defaultChoreSnoozeValue ?? 2,
    write: (value, settings) => {
      const unit = settings.modulePrefs?.defaultChoreSnoozeUnit ?? 'days';
      const maxByUnit = unit === 'years' ? 10 : unit === 'months' ? 120 : unit === 'weeks' ? 520 : 3650;
      const n = Math.max(1, Math.min(maxByUnit, Math.round(Number(value) || 1)));
      return { settings: { modulePrefs: { ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}), defaultChoreSnoozeValue: n, defaultChoreSnoozeUnit: unit } } };
    },
  },
  {
    id: 'chores.defaults.snoozeUnit', binding: ['settings.modulePrefs.defaultChoreSnoozeUnit'], module: 'chores', category: 'module_settings', label: 'Default snooze unit',
    description: 'Calendar unit for the global default chore snooze.',
    control: select(['days', 'Days'], ['weeks', 'Weeks'], ['months', 'Months'], ['years', 'Years']),
    scope: 'installation', localExposure: true, placements: SHEET,
    keywords: ['snooze', 'unit', 'days', 'weeks', 'months', 'years', 'default snooze'],
    read: settings => settings.modulePrefs?.defaultChoreSnoozeUnit ?? 'days',
    write: (value, settings) => {
      const unit = (value === 'weeks' || value === 'months' || value === 'years' ? value : 'days') as 'days' | 'weeks' | 'months' | 'years';
      const maxByUnit = unit === 'years' ? 10 : unit === 'months' ? 120 : unit === 'weeks' ? 520 : 3650;
      const curVal = settings.modulePrefs?.defaultChoreSnoozeValue ?? 2;
      const clampedVal = Math.max(1, Math.min(maxByUnit, Math.round(curVal)));
      return { settings: { modulePrefs: { ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}), defaultChoreSnoozeValue: clampedVal, defaultChoreSnoozeUnit: unit } } };
    },
  },
  mp('chores.defaults.room', 'chores', 'defaultChoreRoom', 'Default room', 'Room for new chores.', text(40, 'Kitchen'), ['room', 'location']),
  mp('chores.defaults.autoDeduct', 'chores', 'autoDeductSuppliesDefault', 'Use up supplies', 'New chores deduct supplies from the pantry when done.', toggle, ['supplies', 'inventory', 'deduct']),
  mp('chores.display.freshness', 'chores', 'showChoreFreshnessBar', 'Freshness bar', 'Show how fresh each chore is.', toggle, ['freshness', 'room health', 'bar']),
  mp('chores.display.explanation', 'chores', 'showChoreExplanation', 'Why it is due', 'Show why a chore is due now.', toggle, ['explanation', 'why']),
  {
    id: 'chores.reminders', binding: ['settings.notificationPrefs.notifyChores'], module: 'chores', category: 'module_settings', label: 'Chore reminders', description: 'A daily reminder of chores that are due.',
    control: toggle, scope: 'installation', localExposure: true, placements: SHEET, keywords: ['reminder', 'notification', 'digest', 'default reminder timing'],
    read: settings => settings.notificationPrefs?.notifyChores ?? true,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, notifyChores: Boolean(value) } } }),
  },
  {
    id: 'chores.reminderTime', binding: ['settings.notificationPrefs.choreReminderTime'], module: 'chores', category: 'module_settings', label: 'Reminder time', description: 'When the daily chore reminder arrives.',
    control: time, scope: 'installation', localExposure: true, placements: SHEET, keywords: ['reminder time', 'digest'], dependsOn: ['chores.reminders'],
    read: settings => settings.notificationPrefs?.choreReminderTime ?? '09:00',
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, choreReminderTime: String(value) } } }),
  },
  mp('chores.titleClick', 'chores', 'choreTitleClickAction', 'Tapping a chore title', 'What happens when you tap a chore’s title.', select(...CLICK_ACTIONS), ['click', 'tap', 'title']),

  // Notes
  mp('notes.editor.font', 'notes', 'noteFontFamily', 'Editor font', 'Font for notes.', select(['sans', 'Sans serif'], ['serif', 'Serif'], ['mono', 'Monospace']), ['font', 'typeface', 'editor preferences']),
  mp('notes.editor.fontSize', 'notes', 'noteFontSizePx', 'Editor text size', 'Text size for notes.', num(11, 28, 1, 'px'), ['font size', 'text size']),
  mp('notes.editor.width', 'notes', 'noteEditorWidth', 'Editor width', 'How wide the writing area is.', select(['narrow', 'Narrow'], ['standard', 'Standard'], ['wide', 'Wide']), ['width', 'column']),
  mp('notes.editor.defaultView', 'notes', 'defaultNoteViewMode', 'Open notes in', 'Edit, split or preview when a note opens.', select(['edit', 'Edit'], ['split', 'Split'], ['preview', 'Preview']), ['preview', 'markdown', 'split']),
  mp('notes.editor.wordStats', 'notes', 'showNoteWordStats', 'Word count', 'Show words and reading time.', toggle, ['word count', 'statistics']),
  mp('notes.editor.timestamp', 'notes', 'autoTimestampNewNotes', 'Timestamp new notes', 'Start new notes with the date and time.', toggle, ['timestamp', 'date']),

  // Time
  mp('time_suite.timer.autoRepeat', 'time_suite', 'defaultTimerAutoRepeat', 'Repeat timers', 'New timers restart when they finish.', toggle, ['timer', 'repeat', 'loop', 'default timer behavior'], { inPanel: 'time_suite' }),
  mp('time_suite.stopwatch.precision', 'time_suite', 'stopwatchPrecision', 'Stopwatch precision', 'Smallest unit the stopwatch shows.', select(['seconds', 'Seconds'], ['centiseconds', 'Hundredths'], ['milliseconds', 'Thousandths']), ['stopwatch', 'precision'], { inPanel: 'time_suite' }),
  mp('time_suite.stopwatch.extremes', 'time_suite', 'stopwatchHighlightExtremes', 'Highlight fastest and slowest laps', 'Mark the best and worst laps.', toggle, ['laps', 'stopwatch'], { inPanel: 'time_suite' }),
  mp('time_suite.alarm.snooze', 'time_suite', 'defaultAlarmSnoozeMin', 'Default snooze', 'Snooze length for new alarms.', num(1, 60, 1, 'min'), ['snooze', 'alarm'], { inPanel: 'time_suite' }),
  mp('time_suite.alarm.profile', 'time_suite', 'defaultAlarmProfile', 'Default alarm style', 'How insistent new alarms are.', select(['gentle', 'Gentle'], ['persistent', 'Persistent'], ['urgent', 'Urgent']), ['alarm', 'profile', 'default alarm sound'], { inPanel: 'time_suite' }),
  mp('time_suite.alarm.ramp', 'time_suite', 'defaultAlarmRampSec', 'Volume ramp', 'Seconds an alarm takes to reach full volume.', num(0, 120, 5, 's'), ['alarm volume', 'ramp', 'fade in', 'default alarm volume'], { inPanel: 'time_suite' }),
  mp('time_suite.alarm.countdown', 'time_suite', 'showNextAlarmCountdown', 'Next alarm countdown', 'Show the time until the next alarm.', toggle, ['next alarm', 'countdown'], { inPanel: 'time_suite' }),
  {
    id: 'time_suite.alarm.ringingLimit', binding: ['settings.notificationPrefs.alarmMaxRingMinutes'], module: 'time_suite', category: 'module_settings', label: 'Maximum alarm ringing duration',
    description: 'How long an alarm can ring before it is marked missed. Individual alarms can override this setting.',
    control: { kind: 'select', options: ALARM_RING_DURATION_OPTIONS }, scope: 'installation', localExposure: false, placements: [], inPanel: 'time_suite',
    keywords: ['alarm', 'ringing', 'duration', 'missed'],
    read: settings => settings.notificationPrefs?.alarmMaxRingMinutes ?? 0,
    write: (value, settings) => isAlarmRingMinutes(value) ? { settings: { notificationPrefs: { ...settings.notificationPrefs, alarmMaxRingMinutes: value } } } : {},
  },
  {
    id: 'time_suite.alarm.autoSnoozeOnExpiry', binding: ['settings.notificationPrefs.alarmAutoSnoozeOnExpiry'], module: 'time_suite', category: 'module_settings', label: 'Snooze once after the ringing limit',
    description: 'Use the alarm’s snooze duration for one additional ring after it is marked missed.',
    control: toggle, scope: 'installation', localExposure: false, placements: [], inPanel: 'time_suite',
    keywords: ['alarm', 'snooze', 'missed'],
    read: settings => settings.notificationPrefs?.alarmAutoSnoozeOnExpiry === true,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, alarmAutoSnoozeOnExpiry: value === true } } }),
  },
  {
    id: 'time_suite.alarm.upcomingOverview', binding: ['settings.notificationPrefs.persistentUpcomingAlarmNotification'], module: 'time_suite', category: 'module_settings', label: 'Upcoming alarms notification',
    description: 'Silent rolling overview of alarms inside the configured window (grouped with Skip this one on Android).',
    control: toggle, scope: 'installation', localExposure: true, placements: SHEET, inPanel: 'time_suite',
    keywords: ['upcoming alarms', '12 hours', 'skip this one', 'alarm notification', 'rolling window'],
    read: settings => Boolean(settings.notificationPrefs?.persistentUpcomingAlarmNotification),
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, persistentUpcomingAlarmNotification: Boolean(value) } } }),
  },
  {
    id: 'time_suite.alarm.upcomingWindowHours', binding: ['settings.notificationPrefs.upcomingAlarmWindowHours'], module: 'time_suite', category: 'module_settings', label: 'Upcoming alarm window',
    description: 'Hours ahead included in the rolling upcoming alarms overview (default 12 hours).',
    control: num(1, 48, 1, 'h'), scope: 'installation', localExposure: true, placements: SHEET, inPanel: 'time_suite',
    dependsOn: ['time_suite.alarm.upcomingOverview'],
    keywords: ['upcoming alarms', 'window', 'hours', '12h'],
    read: settings => settings.notificationPrefs?.upcomingAlarmWindowHours ?? 12,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, upcomingAlarmWindowHours: Math.max(1, Math.min(48, Math.round(Number(value) || 12))) } } }),
  },
  {
    id: 'time_suite.alarm.upcomingShowActions', binding: ['settings.notificationPrefs.upcomingAlarmShowActions'], module: 'time_suite', category: 'module_settings', label: 'Notification Skip this one action',
    description: 'Show individual Skip this one buttons on Android upcoming alarm notifications.',
    control: toggle, scope: 'installation', localExposure: true, placements: SHEET, inPanel: 'time_suite',
    dependsOn: ['time_suite.alarm.upcomingOverview'],
    keywords: ['skip this one', 'notification action', 'android'],
    read: settings => settings.notificationPrefs?.upcomingAlarmShowActions !== false,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, upcomingAlarmShowActions: Boolean(value) } } }),
  },
  {
    id: 'time_suite.alarm.upcomingGroupMode', binding: ['settings.notificationPrefs.upcomingAlarmGroupMode'], module: 'time_suite', category: 'module_settings', label: 'Upcoming notification grouping',
    description: 'Show a grouped summary with individual alarm cards or a single summary notification on Android.',
    control: select(['grouped', 'Grouped summary + individual alarms'], ['summary_only', 'Summary notification only']),
    scope: 'installation', localExposure: true, placements: SHEET, inPanel: 'time_suite',
    dependsOn: ['time_suite.alarm.upcomingOverview'],
    keywords: ['group', 'summary', 'upcoming alarms', 'notification'],
    read: settings => settings.notificationPrefs?.upcomingAlarmGroupMode ?? 'grouped',
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, upcomingAlarmGroupMode: value === 'summary_only' ? 'summary_only' : 'grouped' } } }),
  },
  {
    id: 'time_suite.alarm.advanceReminderEnabled', binding: ['settings.notificationPrefs.alarmAdvanceReminderEnabled'], module: 'time_suite', category: 'module_settings', label: 'Pre-alarm advance reminder',
    description: 'Optional silent reminder shortly before an alarm rings, separate from the rolling overview.',
    control: toggle, scope: 'installation', localExposure: true, placements: SHEET, inPanel: 'time_suite',
    keywords: ['advance reminder', 'pre-alarm', '15 minutes', 'before alarm'],
    read: settings => Boolean(settings.notificationPrefs?.alarmAdvanceReminderEnabled),
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, alarmAdvanceReminderEnabled: Boolean(value) } } }),
  },
  {
    id: 'time_suite.alarm.advanceReminderMin', binding: ['settings.notificationPrefs.alarmAdvanceReminderMin'], module: 'time_suite', category: 'module_settings', label: 'Advance reminder lead time',
    description: 'Minutes before an alarm triggers to post the optional pre-alarm reminder.',
    control: num(1, 120, 5, 'min'), scope: 'installation', localExposure: true, placements: SHEET, inPanel: 'time_suite',
    dependsOn: ['time_suite.alarm.advanceReminderEnabled'],
    keywords: ['advance reminder', 'lead time', 'minutes', '15 min'],
    read: settings => settings.notificationPrefs?.alarmAdvanceReminderMin ?? 15,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, alarmAdvanceReminderMin: Math.max(1, Math.min(120, Math.round(Number(value) || 15))) } } }),
  },
  // Prompt 2.4.1: the panel this opens holds timer, stopwatch and alarm options (the clock face is chosen on the Clock tab
  // and in Quick Glance), so its label and description now say so. The ID is unchanged.
  panelSetting('time_suite.clock', 'time_suite', 'module_settings', 'Timer, stopwatch and alarm options', 'Sounds, notifications and defaults for timers, the stopwatch and alarms.', { modulePanel: 'time_suite' }, ['timer', 'stopwatch', 'alarm', 'chime', 'notification']),
  // Prompt 2.4.1A1 (OWNER-FIX-06): the Time Suite bar on this device (Clock & Alarms settings, Time Suite bar section).
  panelSetting('time_suite.bar', 'time_suite', 'module_settings', 'Time Suite bar', 'What the bar at the top of the app shows on this device: timers, stopwatches, pinned alarms and the next alarm.', { modulePanel: 'time_suite' }, ['top bar', 'mini bar', 'time bar', 'next alarm', 'pinned alarms', 'pin alarm', 'timer bar', 'stopwatch bar', 'hide bar'], { scope: 'device' }),
  panelSetting('time_suite.notifications', 'time_suite', 'notifications', 'Timer and alarm notifications', 'Lock screen, persistent notifications and actions for timers, stopwatch and alarms.', { tab: 'notifications' }, ['timer notification', 'lock screen', 'alarm notification']),

  // Music
  panelSetting('music.audio', 'music', 'module_settings', 'Audio, playback and library', 'Audio quality, Pure and Custom audio, equalizer, crossfade, mini-player and offline cache.', { tab: 'music' }, ['audio quality', 'equalizer', 'crossfade', 'cache', 'offline', 'navidrome', 'pure audio', 'discovery', 'playback defaults']),

  // Finance
  app('finance.currency', 'finance', 'module_settings', 'defaultCurrency', 'Default currency', 'Currency for new bills, budgets and expenses.', text(3, 'USD'), ['currency', 'money', 'usd', 'eur']),

  // Diary, Thoughts, Meals, Quick Glance and other module panels
  panelSetting('diary.panel', 'diary', 'module_settings', 'Diary paper, moods and prompts', 'Journal paper, custom moods, rating scale and reflection prompts.', { modulePanel: 'diary' }, ['moods', 'prompts', 'rating', 'journal']),
  panelSetting('quick_glance.panel', 'quick_glance', 'module_settings', 'Quick Glance cards and actions', 'Which cards, quick actions and clock face appear.', { modulePanel: 'quick_glance' }, ['widgets', 'cards', 'quick actions', 'default widget configuration']),
  app('quick_glance.facts', 'quick_glance', 'module_settings', 'showFactsWidget', 'Facts card', 'Show the daily facts card.', toggle, ['facts']),

  // Smart home and AI connection settings live with connections
  panelSetting('smart_home.connection', 'smart_home', 'connections', 'Home Assistant connection', 'Server address, token and timeout for Home Assistant.', { tab: 'integrations' }, ['home assistant', 'timeout', 'token', 'smart home']),
  panelSetting('ai_assistant.connection', 'ai_assistant', 'connections', 'AI assistant connection', 'Model server, model and timeouts for the AI assistant.', { tab: 'connections' }, ['ai', 'ollama', 'model', 'server timeout']),

  // Navigation (device)
  panelSetting('navigation.bottomBar', 'app', 'navigation', 'Bottom bar', 'Which tabs the phone bottom bar shows, and their labels.', { tab: 'modules' }, ['bottom bar', 'tabs', 'mobile navigation']),
  panelSetting('navigation.modules', 'app', 'navigation', 'Enabled modules', 'Turn whole modules on or off.', { tab: 'modules', anchorId: 'dp-settings-enabled-modules' }, ['enable', 'disable', 'modules']),

  // Notifications (quick switches; the full panel stays the editor)
  {
    id: 'notifications.enabled', binding: ['settings.notificationPrefs.enabled'], module: 'app', category: 'notifications', label: 'Notifications', description: 'Allow Planaday to notify you.',
    control: toggle, scope: 'installation', localExposure: false, placements: [], keywords: ['notifications', 'alerts', 'off'],
    read: settings => settings.notificationPrefs?.enabled ?? true,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, enabled: Boolean(value) } } }),
  },
  {
    id: 'notifications.quietHours', binding: ['settings.notificationPrefs.quietHoursEnabled'], module: 'app', category: 'notifications', label: 'Quiet hours', description: 'Silence non-urgent notifications at night.',
    control: toggle, scope: 'installation', localExposure: false, placements: [], keywords: ['quiet hours', 'do not disturb', 'night'],
    read: settings => settings.notificationPrefs?.quietHoursEnabled ?? false,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, quietHoursEnabled: Boolean(value) } } }),
  },
  {
    id: 'notifications.volume', binding: ['settings.notificationPrefs.volume'], module: 'app', category: 'notifications', label: 'Notification volume', description: 'Volume of chimes and alerts.',
    control: num(0, 100, 5, '%'), scope: 'installation', localExposure: false, placements: [], keywords: ['volume', 'sound', 'loudness'],
    read: settings => settings.notificationPrefs?.volume ?? 70,
    write: (value, settings) => ({ settings: { notificationPrefs: { ...settings.notificationPrefs, volume: Number(value) } } }),
  },

  // Sync (device policy)
  panelSetting('sync.policy', 'app', 'offline', 'Sync policy', 'When this device syncs: right away, after inactivity, on a schedule, Wi-Fi only or while charging.', { tab: 'sync' }, ['sync policy', 'wifi only', 'charging', 'schedule', 'synchronization settings']),
  panelSetting('security.pairing', 'app', 'security', 'Pairing and authorized devices', 'Pair devices, review authorized devices and rotate credentials.', { tab: 'sync', anchorId: 'dp-settings-security' }, ['pairing', 'devices', 'credentials'], { permission: 'owner' }),
  panelSetting('diagnostics.storage', 'app', 'diagnostics', 'Storage diagnostics and repair', 'Check storage, repair damaged records and recover held alarms.', { tab: 'sync', anchorId: 'dp-settings-diagnostics' }, ['troubleshooting', 'repair', 'diagnostics']),
];

const REGISTRY_BY_ID = new Map(SETTINGS_REGISTRY.map(setting => [setting.id, setting]));

export function settingDefinition(id: string): SettingDefinition | undefined {
  return REGISTRY_BY_ID.get(id);
}

export function settingsForModule(module: LayoutModuleId): SettingDefinition[] {
  return SETTINGS_REGISTRY.filter(setting => setting.module === module);
}

/** Settings owned elsewhere that a module's settings page lists as related. */
export function relatedSettingsForModule(module: LayoutModuleId): SettingDefinition[] {
  return SETTINGS_REGISTRY.filter(setting => setting.module !== module && setting.alsoIn?.includes(module));
}

export function settingsForCategory(category: CenterCategoryId): SettingDefinition[] {
  return SETTINGS_REGISTRY.filter(setting => setting.category === category);
}

export function readSetting(setting: SettingDefinition, settings: AppSettings, device: DeviceLocalPrefs): unknown {
  return setting.read ? setting.read(settings, device) : undefined;
}

/** Returns an error message, or null when the value may be stored. */
export function validateSettingValue(setting: SettingDefinition, value: unknown): string | null {
  const control = setting.control;
  switch (control.kind) {
    case 'toggle': return typeof value === 'boolean' ? null : 'Choose on or off.';
    case 'select': return control.options.some(option => option.value === value) ? null : 'Choose one of the listed options.';
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'Enter a number.';
      if (value < control.min || value > control.max) return `Enter a value from ${control.min} to ${control.max}.`;
      return null;
    }
    case 'text': {
      if (typeof value !== 'string') return 'Enter text.';
      if (!value.trim()) return 'This cannot be empty.';
      return value.length > control.maxLength ? `Use at most ${control.maxLength} characters.` : null;
    }
    case 'time': return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? null : 'Enter a time as HH:MM.';
    case 'panel': return 'This setting is edited in its panel.';
  }
}

/** Plans a write after validating it; never writes a value its control would reject. */
export function planSettingWrite(setting: SettingDefinition, value: unknown, settings: AppSettings, device: DeviceLocalPrefs): SettingWrite {
  const error = validateSettingValue(setting, value);
  if (error) throw new Error(error);
  if (!setting.write) throw new Error('This setting is edited in its panel.');
  return setting.write(value, settings, device);
}

export interface SettingSearchHit {
  setting: SettingDefinition;
  score: number;
}

export function searchSettings(query: string, moduleLabels: (module: LayoutModuleId) => string): SettingSearchHit[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: SettingSearchHit[] = [];
  for (const setting of SETTINGS_REGISTRY) {
    const moduleLabel = setting.module === 'app' ? '' : moduleLabels(setting.module);
    const label = setting.label.toLowerCase();
    const hay = `${setting.id} ${setting.label} ${setting.description} ${moduleLabel} ${setting.category.replace(/_/g, ' ')} ${setting.keywords.join(' ')}`.toLowerCase();
    if (!words.every(word => hay.includes(word))) continue;
    const score = (label.startsWith(words[0]) ? 4 : 0) + (label.includes(words.join(' ')) ? 3 : 0) + (moduleLabel.toLowerCase().includes(words[0]) ? 1 : 0);
    hits.push({ setting, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.setting.label.localeCompare(b.setting.label));
}
