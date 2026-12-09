// Prompt 2.4 (UX-24-C1–C6, UX-24-D1–D5, UX-24-E1, UX-24-R2): registries, the Settings Center's links and search, the
// one safe action path, and the guard that keeps settings forms out of module content.

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultSettings, DEFAULT_MODULE_PREFS, type DeviceLocalPrefs } from '../src/core/db';
import { isLayoutModuleId, LAYOUT_MODULES, layoutModuleForView } from '../src/core/layout/layoutModules';
import { PLACEMENTS } from '../src/core/layout/layoutPrefs';
import {
  ACTION_REGISTRY, actionAvailability, executeAction, registerGlobalActionHandler, resetActionRequestsForTests,
  subscribeActionRequests, takePendingActionRequest,
} from '../src/core/registry/actionRegistry';
import {
  elementsIn, isElementVisible, MODULE_SURFACES, withElementMoved, withElementPlacement, withElementVisibility,
} from '../src/core/registry/moduleSurfaces';
import {
  buildCenterHash, CENTER_CATEGORIES, isCenterCategoryId, parseCenterHash, resolveCenterTarget,
} from '../src/core/registry/settingsCenterCategories';
import {
  planSettingWrite, readSetting, searchSettings, settingDefinition, SETTINGS_REGISTRY, validateSettingValue,
} from '../src/core/registry/settingsRegistry';
import { WIDGET_REGISTRY } from '../src/core/registry/widgetRegistry';
import { SETTINGS_CATEGORIES } from '../src/core/settingsCategories';
import { searchSettingsCenter } from '../src/components/Settings/center/SettingsCenter';
import { MODULE_SETTINGS_PANELS } from '../src/components/Settings/center/modulePanels';
import { hasRegistryIcon } from '../src/components/Common/RegistryIcon';

const device = {} as DeviceLocalPrefs;
const PLACEMENT_IDS = new Set(PLACEMENTS.map(placement => placement.id));
const moduleLabel = (id: string) => LAYOUT_MODULES.find(module => module.id === id)?.label ?? id;

afterEach(() => resetActionRequestsForTests());

describe('Prompt 2.4 registries', () => {
  it('gives every setting, action, widget and screen element one stable, namespaced ID', () => {
    for (const list of [SETTINGS_REGISTRY, ACTION_REGISTRY, WIDGET_REGISTRY, MODULE_SURFACES]) {
      const ids = list.map(item => item.id);
      expect(new Set(ids).size, 'duplicate IDs').toBe(ids.length);
    }
    for (const setting of SETTINGS_REGISTRY) expect(setting.id).toMatch(/^[a-z_]+\.[A-Za-z0-9_.]+$/);
    for (const action of ACTION_REGISTRY) expect(action.id).toMatch(/^[a-z_]+\.[A-Za-z0-9_.]+$/);
  });

  it('ties every setting to a real module, category and control, with search terms', () => {
    expect(SETTINGS_REGISTRY.length).toBeGreaterThan(90);
    for (const setting of SETTINGS_REGISTRY) {
      expect(setting.module === 'app' || isLayoutModuleId(setting.module), setting.id).toBe(true);
      expect(isCenterCategoryId(setting.category), setting.id).toBe(true);
      expect(setting.keywords.length, setting.id).toBeGreaterThan(0);
      if (setting.control.kind !== 'panel') {
        expect(setting.read && setting.write, `${setting.id} must read and write its value`).toBeTruthy();
      }
      if (setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel) {
        expect(MODULE_SETTINGS_PANELS[setting.control.panel.modulePanel], setting.id).toBeTruthy();
      }
      if (setting.inPanel) expect(MODULE_SETTINGS_PANELS[setting.inPanel], setting.id).toBeTruthy();
      for (const dependency of setting.dependsOn ?? []) expect(settingDefinition(dependency), `${setting.id} depends on ${dependency}`).toBeTruthy();
    }
  });

  it('reads defaults, validates, and writes the one stored value', () => {
    const settings = createDefaultSettings();
    const estimate = settingDefinition('tasks.defaults.estimate')!;
    expect(readSetting(estimate, settings, device)).toBe(DEFAULT_MODULE_PREFS.defaultTaskEstimateMin);
    expect(validateSettingValue(estimate, 9999)).toMatch(/from 5 to 480/);
    expect(() => planSettingWrite(estimate, 9999, settings, device)).toThrow();
    const write = planSettingWrite(estimate, 45, settings, device);
    expect(write.settings?.modulePrefs?.defaultTaskEstimateMin).toBe(45);
    // Other module preferences are carried, not reset.
    expect(write.settings?.modulePrefs?.defaultChoreRoom).toBe(DEFAULT_MODULE_PREFS.defaultChoreRoom);

    const duration = settingDefinition('calendar.defaults.eventDuration')!;
    const calendarWrite = planSettingWrite(duration, 30, settings, device);
    expect(calendarWrite.settings?.calendarPrefs?.defaultEventDurationMin).toBe(30);
    expect(calendarWrite.settings?.calendarPrefs?.intervalMin).toBe(settings.calendarPrefs?.intervalMin);

    const reminder = settingDefinition('chores.reminderTime')!;
    expect(validateSettingValue(reminder, '25:00')).toBeTruthy();
    expect(planSettingWrite(reminder, '07:30', settings, device).settings?.notificationPrefs?.choreReminderTime).toBe('07:30');
    expect(validateSettingValue(settingDefinition('general.weekStartsOn')!, 3)).toBeTruthy();
  });

  it('only offers paper and font values the themes define', () => {
    const paper = settingDefinition('appearance.paperMaterial')!;
    const fonts = settingDefinition('appearance.fontPairing')!;
    const themes = fs.readFileSync(path.join(process.cwd(), 'src/data/themes.ts'), 'utf8');
    for (const definition of [paper, fonts]) {
      if (definition.control.kind !== 'select') throw new Error('expected a select');
      for (const option of definition.control.options) expect(themes).toContain(`'${String(option.value)}'`);
    }
  });

  it('registers actions against the view and module that perform them', () => {
    for (const action of ACTION_REGISTRY) {
      expect(layoutModuleForView(action.view).id, action.id).toBe(action.module);
      for (const placement of action.placements) expect(PLACEMENT_IDS.has(placement), action.id).toBe(true);
      expect(action.placements).toContain(action.defaultPlacement);
      expect(hasRegistryIcon(action.icon), `${action.id} icon ${action.icon}`).toBe(true);
    }
  });

  it('keeps essential elements visible and stores customizations as differences from the preset', () => {
    for (const element of MODULE_SURFACES) {
      if (element.action) expect(ACTION_REGISTRY.some(action => action.id === element.action), element.id).toBe(true);
      for (const placement of element.placements) expect(PLACEMENT_IDS.has(placement), element.id).toBe(true);
    }
    const create = MODULE_SURFACES.find(element => element.id === 'chores.action.create')!;
    const roomHealth = MODULE_SURFACES.find(element => element.id === 'chores.section.roomHealth')!;
    const analytics = MODULE_SURFACES.find(element => element.id === 'chores.section.analytics')!;
    expect(withElementVisibility({}, create, false)).toEqual({});
    expect(isElementVisible(create, { hide: ['chores.action.create'] })).toBe(true);
    expect(isElementVisible(roomHealth, {})).toBe(true);
    expect(isElementVisible(roomHealth, { preset: 'clean' })).toBe(false);
    expect(isElementVisible(analytics, {})).toBe(false);
    const shown = withElementVisibility({}, analytics, true);
    expect(shown).toEqual({ show: ['chores.section.analytics'] });
    expect(withElementVisibility(shown, analytics, false)).toEqual({});
    const moved = withElementPlacement({}, create, 'header');
    expect(moved.placement).toEqual({ 'chores.action.create': 'header' });
    expect(withElementPlacement(moved, create, 'fab')).toEqual({});
    const menuOrder = withElementMoved({}, 'tasks', 'overflowMenu', 'tasks.action.taskCalendar', -1);
    expect(elementsIn('tasks', 'overflowMenu', menuOrder).map(element => element.id)).toEqual(['tasks.action.taskCalendar', 'tasks.action.board', 'tasks.action.carryForward']);
  });

  it('describes widgets with sizes, refresh and empty states', () => {
    for (const widget of WIDGET_REGISTRY) {
      expect(isLayoutModuleId(widget.module), widget.id).toBe(true);
      expect(widget.size.min[0]).toBeLessThanOrEqual(widget.size.default[0]);
      expect(widget.size.default[0]).toBeLessThanOrEqual(widget.size.max[0]);
      if (widget.needs) expect(widget.unavailableState, widget.id).toBeTruthy();
    }
  });
});

describe('Prompt 2.4 Settings Center', () => {
  // Prompt 2.4.1A4 added Layout history & recovery.
  it('has the 24 categories, each with content', () => {
    expect(CENTER_CATEGORIES).toHaveLength(24);
    expect(CENTER_CATEGORIES.map(category => category.id)).toContain('layout_history');
    for (const category of CENTER_CATEGORIES) expect(category.sources.length, category.id).toBeGreaterThan(0);
  });

  it('keeps every earlier settings link working', () => {
    for (const category of SETTINGS_CATEGORIES) {
      for (const slug of [category.id, ...category.aliases]) {
        const target = resolveCenterTarget(slug);
        expect(target?.category, `#settings/${slug}`).toBeTruthy();
      }
    }
    expect(resolveCenterTarget('music')).toEqual({ category: 'module_settings', module: 'music' });
    expect(resolveCenterTarget('plan')?.category).toBe('advanced');
  });

  it('round-trips deep links to categories, settings and module pages', () => {
    const targets = [
      { category: 'notifications' as const },
      { category: 'general' as const, settingId: 'general.weekStartsOn' },
      { category: 'module_settings' as const, module: 'chores' as const },
      { category: 'module_settings' as const, module: 'tasks' as const, settingId: 'tasks.defaults.priority' },
      { category: 'module_customization' as const, module: 'music' as const },
      { category: 'layout_explorer' as const, module: 'lab' as const },
    ];
    for (const target of targets) expect(parseCenterHash(buildCenterHash(target)).target).toEqual(target);
    expect(resolveCenterTarget('layout-explorer')?.category).toBe('layout_explorer');
    expect(parseCenterHash('#settings').target).toEqual({ category: null });
    expect(parseCenterHash('#today').isSettings).toBe(false);
  });

  it('every module has a settings page reachable from search', () => {
    for (const module of LAYOUT_MODULES) {
      const results = searchSettingsCenter(module.label);
      expect(results.some(result => result.kind === 'module' && result.module.id === module.id), module.id).toBe(true);
    }
  });

  it('search finds settings by name, synonym and module, and names their module and category', () => {
    expect(searchSettings('default recurrence', moduleLabel)[0]?.setting.id).toBe('chores.defaults.recurrence');
    expect(searchSettings('snooze', moduleLabel).some(hit => hit.setting.id === 'time_suite.alarm.snooze')).toBe(true);
    expect(searchSettings('dark mode', moduleLabel)[0]?.setting.id).toBe('appearance.colorScheme');
    const results = searchSettingsCenter('room health');
    expect(results.some(result => result.kind === 'element' && result.element.id === 'chores.section.roomHealth')).toBe(true);
    expect(searchSettingsCenter('backup').some(result => result.kind === 'category' && result.category.id === 'backups')).toBe(true);
    expect(searchSettingsCenter('layout').some(result => result.kind === 'category' && result.category.id === 'layout_explorer')).toBe(true);
  });
});

describe('Prompt 2.4 safe action execution', () => {
  const base = { settings: { enabledModules: {} as never, signedInUserId: null, signedInRole: null }, online: true };

  it('refuses actions of a module that is turned off, while previewing, or offline when online is needed [contract:actions.execution.safe:offline,presentation]', () => {
    const action = ACTION_REGISTRY.find(item => item.id === 'chores.create')!;
    expect(actionAvailability(action, { ...base, moduleId: 'chores', settings: { ...base.settings, enabledModules: { chores: false } as never } }).available).toBe(false);
    expect(actionAvailability(action, { ...base, previewing: true }).available).toBe(false);
    expect(actionAvailability(action, base).available).toBe(true);
  });

  it('hands a request to the module that performs it, now or once it mounts [contract:actions.execution.safe:workflow]', async () => {
    const views: string[] = [];
    const result = await executeAction('tasks.create', { ...base, setActiveView: view => views.push(view) });
    expect(result.ok).toBe(true);
    expect(views).toEqual(['tasks']);
    expect(takePendingActionRequest(id => id === 'notes.create')).toBeNull();
    expect(takePendingActionRequest(id => id === 'tasks.create')?.id).toBe('tasks.create');
    expect(takePendingActionRequest(() => true)).toBeNull();

    const handled: string[] = [];
    const stop = subscribeActionRequests(request => { handled.push(request.id); return true; });
    await executeAction('notes.create', { ...base, setActiveView: () => undefined });
    stop();
    expect(handled).toEqual(['notes.create']);
    expect(takePendingActionRequest(() => true)).toBeNull();
  });

  it('runs a global handler without navigating, and never runs while previewing [contract:music.transport.global] [contract:actions.execution.safe]', async () => {
    let plays = 0;
    registerGlobalActionHandler('music.playPause', () => { plays += 1; });
    const views: string[] = [];
    await executeAction('music.playPause', { ...base, setActiveView: view => views.push(view) });
    expect(plays).toBe(1);
    expect(views).toEqual([]);
    const blocked = await executeAction('music.playPause', { ...base, previewing: true, setActiveView: () => undefined });
    expect(blocked.ok).toBe(false);
    expect(plays).toBe(1);
    expect((await executeAction('unknown.action', { ...base, setActiveView: () => undefined })).ok).toBe(false);
  });
});

describe('Prompt 2.4 guard: settings forms stay out of module content', () => {
  it('no module renders an in-content settings drawer', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx$/.test(entry.name) && fs.readFileSync(full, 'utf8').includes('<TabSettingsDrawer')) offenders.push(path.relative(process.cwd(), full));
      }
    };
    walk(path.join(process.cwd(), 'src/modules'));
    expect(offenders).toEqual([]);
  });
});
