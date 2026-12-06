// Prompt 2.4 (UX-24-J1–J9, UX-24-K1–K6, UX-24-N1, UX-24-R2): application-wide and per-module layout preferences,
// inheritance with its source, bulk changes and confirmation, profiles, restore, contexts, validation and import.
import { describe, expect, it } from 'vitest';
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import { LAYOUT_CATEGORIES, LAYOUT_MODULES, layoutModuleForView, searchLayoutModules } from '../src/core/layout/layoutModules';
import {
  BUILTIN_LAYOUT_PROFILES, buildLayoutInput, createProfileFromCurrent, emptyLayoutContext, exportLayoutProfile,
  importLayoutProfile, layoutContextKey, moduleInherits, normalizeCustomization, normalizeDeviceLayout,
  normalizeLayoutProfiles, OFFERED_SETTINGS_EXPOSURES, planApplyProfile, planLayoutChange, planRestorePrevious, recommendLayouts,
  resolveCustomization, resolveModuleLayout, resolveShellLayout, type LayoutResolutionInput,
} from '../src/core/layout/layoutPrefs';
import { isDeliveredPresentationMode } from '../src/core/presentationMode';
import type { NavView } from '../src/core/types';

const NOW = '2026-12-05T12:00:00.000Z';

function input(over: Partial<LayoutResolutionInput> = {}): LayoutResolutionInput {
  return { context: emptyLayoutContext(), deviceDefault: undefined, profile: null, workspaceInterfaceMode: 'advanced', ...over };
}

function apply(base: LayoutResolutionInput, plan: ReturnType<typeof planLayoutChange>): LayoutResolutionInput {
  return {
    ...base, context: plan.context,
    deviceDefault: plan.deviceDefault ?? (plan.clearDeviceDefault ? undefined : base.deviceDefault),
  };
}

describe('Prompt 2.4 layout modules', () => {
  it('gives every routed view exactly one layout module and keeps IDs unique', () => {
    const views = Object.keys(PHONE_MODULE_MATRIX) as NavView[];
    const owners = new Map<NavView, string[]>();
    for (const module of LAYOUT_MODULES) for (const view of module.views) owners.set(view, [...(owners.get(view) ?? []), module.id]);
    for (const view of views) expect(owners.get(view), view).toHaveLength(1);
    expect([...owners.keys()].sort()).toEqual([...views].sort());
    expect(new Set(LAYOUT_MODULES.map(module => module.id)).size).toBe(LAYOUT_MODULES.length);
    const categories = new Set(LAYOUT_CATEGORIES.map(category => category.id));
    for (const module of LAYOUT_MODULES) {
      expect(categories.has(module.category), module.id).toBe(true);
      expect(module.purpose.length, module.id).toBeGreaterThan(20);
    }
  });

  it('presents the Clock tabs as one module and keeps Goals and Habits apart', () => {
    expect(new Set(['clock', 'alarms', 'timers', 'stopwatch'].map(view => layoutModuleForView(view as NavView).id))).toEqual(new Set(['time_suite']));
    expect(layoutModuleForView('goals').id).not.toBe(layoutModuleForView('habits').id);
  });

  it('finds modules by alias and category words', () => {
    expect(searchLayoutModules('pomodoro').map(module => module.id)).toContain('time_suite');
    expect(searchLayoutModules('navidrome').map(module => module.id)).toEqual(['music']);
  });
});

describe('Prompt 2.4 layout resolution', () => {
  it('follows the device default, then a profile, then the workspace, then Advanced, and reports the source', () => {
    expect(resolveShellLayout(input())).toMatchObject({ mode: 'advanced', source: 'workspace' });
    expect(resolveShellLayout(input({ workspaceInterfaceMode: 'simple' }))).toMatchObject({ mode: 'simple', source: 'workspace' });
    const profile = BUILTIN_LAYOUT_PROFILES.find(item => item.id === 'builtin:everyday_phone')!;
    expect(resolveShellLayout(input({ profile }))).toMatchObject({ mode: 'phone', source: 'profile-default' });
    expect(resolveShellLayout(input({ profile, deviceDefault: 'simple' }))).toMatchObject({ mode: 'simple', source: 'device-default' });
  });

  it('lets a module override win over every default, and a profile override over the defaults', () => {
    const context = { ...emptyLayoutContext(), moduleOverrides: { music: 'simple' } };
    const base = input({ context, deviceDefault: 'phone' });
    expect(resolveModuleLayout(base, 'music')).toMatchObject({ mode: 'simple', source: 'device-override' });
    expect(resolveModuleLayout(base, 'notes')).toMatchObject({ mode: 'phone', source: 'device-default' });
    expect(moduleInherits(base, 'music')).toBe(false);
    expect(moduleInherits(base, 'notes')).toBe(true);
    const profile = { ...BUILTIN_LAYOUT_PROFILES[0], moduleOverrides: { notes: 'advanced' } };
    expect(resolveModuleLayout({ ...base, profile }, 'notes')).toMatchObject({ mode: 'advanced', source: 'profile-override' });
  });

  it('skips a planned or unknown mode with a reason, and keeps it stored for later', () => {
    const context = { ...emptyLayoutContext(), moduleOverrides: { notes: 'minimalist', music: 'hologram' } };
    const base = input({ context, deviceDefault: 'custom' });
    const notes = resolveModuleLayout(base, 'notes');
    expect(notes.mode).toBe('advanced');
    expect(notes.skipped.map(item => item.mode)).toEqual(['minimalist', 'custom']);
    expect(notes.skipped[0].reason).toMatch(/planned/);
    expect(resolveModuleLayout(base, 'music').skipped[0].reason).toMatch(/not a layout this version knows/);
    expect(normalizeDeviceLayout({ version: 1, contexts: { default: context } }).contexts.default.moduleOverrides).toEqual({ notes: 'minimalist', music: 'hologram' });
  });

  it('keeps customization separately for every module and mode, active or not (UX-24-K4)', () => {
    const context = { ...emptyLayoutContext(), customizations: { 'music::phone': { preset: 'detailed' as const }, 'music::advanced': { preset: 'clean' as const } } };
    const base = input({ context });
    expect(resolveCustomization(base, 'music', 'phone')).toEqual({ preset: 'detailed' });
    expect(resolveCustomization(base, 'music', 'advanced')).toEqual({ preset: 'clean' });
    // Switching the module's mode does not remove the other mode's customization.
    const moved = apply(base, planLayoutChange(base, { scope: 'module', module: 'music', mode: 'simple' }, NOW));
    expect(resolveCustomization(moved, 'music', 'phone')).toEqual({ preset: 'detailed' });
  });
});

describe('Prompt 2.4 layout changes', () => {
  it('changes only inheriting modules when the global layout changes, keeping overrides (17-step check, steps 1–9)', () => {
    let state = input();
    state = apply(state, planLayoutChange(state, { scope: 'global-preserve', mode: 'phone' }, NOW));
    expect(LAYOUT_MODULES.every(module => resolveModuleLayout(state, module.id).mode === 'phone')).toBe(true);
    state = apply(state, planLayoutChange(state, { scope: 'module', module: 'music', mode: 'advanced' }, NOW));
    state = apply(state, planLayoutChange(state, { scope: 'module', module: 'notes', mode: 'simple' }, NOW));
    const plan = planLayoutChange(state, { scope: 'global-preserve', mode: 'advanced' }, NOW);
    expect(plan.removedOverrides).toEqual([]);
    expect(plan.affected).not.toContain('music');
    expect(plan.affected).not.toContain('notes');
    expect(plan.affected).toContain('chores');
    state = apply(state, plan);
    expect(resolveModuleLayout(state, 'music').mode).toBe('advanced');
    expect(resolveModuleLayout(state, 'notes').mode).toBe('simple');
    expect(resolveModuleLayout(state, 'chores').mode).toBe('advanced');
    expect(resolveShellLayout(state).mode).toBe('advanced');
  });

  it('restores inheritance, applies to selected modules and categories with counts, and asks before bulk changes', () => {
    let state = apply(input(), planLayoutChange(input(), { scope: 'module', module: 'notes', mode: 'simple' }, NOW));
    state = apply(state, planLayoutChange(state, { scope: 'inherit', modules: ['notes'] }, NOW));
    expect(moduleInherits(state, 'notes')).toBe(true);
    const many = planLayoutChange(state, { scope: 'modules', modules: ['tasks', 'chores', 'today'], mode: 'phone' }, NOW);
    expect(many.requiresConfirmation).toBe(true);
    expect([...many.affected].sort()).toEqual(['chores', 'tasks', 'today']);
    const category = planLayoutChange(state, { scope: 'category', category: 'kitchen_finance', mode: 'phone' }, NOW);
    expect(category.affected.length).toBe(LAYOUT_MODULES.filter(module => module.category === 'kitchen_finance').length);
  });

  it('removes overrides only on an explicit global reset, says how many, and needs confirmation', () => {
    let state = apply(input(), planLayoutChange(input(), { scope: 'modules', modules: ['music', 'notes'], mode: 'simple' }, NOW));
    const reset = planLayoutChange(state, { scope: 'global-reset', mode: 'phone' }, NOW);
    expect(reset.requiresConfirmation).toBe(true);
    expect([...reset.removedOverrides].sort()).toEqual(['music', 'notes']);
    expect(reset.summary).toMatch(/2 module overrides removed/);
    state = apply(state, reset);
    expect(resolveModuleLayout(state, 'music')).toMatchObject({ mode: 'phone', source: 'device-default' });
  });

  it('refuses to apply a planned mode', () => {
    expect(() => planLayoutChange(input(), { scope: 'global-preserve', mode: 'minimalist' }, NOW)).toThrow(/not available/);
    expect(() => planLayoutChange(input(), { scope: 'module', module: 'music', mode: 'custom' }, NOW)).toThrow(/not available/);
  });

  it('applies a profile, then restores the previous layout exactly, and can toggle back (steps 13–14)', () => {
    let state = input({ deviceDefault: 'advanced', context: { ...emptyLayoutContext(), moduleOverrides: { chores: 'phone' } } });
    const profile = BUILTIN_LAYOUT_PROFILES.find(item => item.id === 'builtin:minimal_distraction')!;
    const applied = planApplyProfile(state, profile, NOW);
    expect(applied.requiresConfirmation).toBe(true);
    state = { ...apply(state, applied), profile };
    expect(resolveShellLayout(state)).toMatchObject({ mode: 'simple', source: 'profile-default' });
    expect(resolveModuleLayout(state, 'chores').mode).toBe('simple');
    const restore = planRestorePrevious(state, NOW)!;
    state = { ...apply(state, restore), profile: null };
    expect(resolveShellLayout(state).mode).toBe('advanced');
    expect(resolveModuleLayout(state, 'chores')).toMatchObject({ mode: 'phone', source: 'device-override' });
    expect(state.context.restorePoint?.activeLayoutProfileId).toBe(profile.id);
  });
});

describe('Prompt 2.4 contexts, validation and profiles', () => {
  it('keeps each family profile in its own context (UX-24-D5)', () => {
    expect(layoutContextKey({ familyProfiles: [{ id: 'a' }], activeProfileId: 'a' })).toBe('default');
    expect(layoutContextKey({ familyProfiles: [{ id: 'a' }, { id: 'b' }], activeProfileId: 'b' })).toBe('profile:b');
    expect(layoutContextKey({ familyProfiles: [{ id: 'a' }, { id: 'b' }], activeProfileId: 'all' })).toBe('default');
    const device = { version: 1, contexts: { 'profile:b': { moduleOverrides: { music: 'phone' }, defaultMode: 'simple' } } };
    const forB = buildLayoutInput({ familyProfiles: [{ id: 'a' }, { id: 'b' }], activeProfileId: 'b' }, { presentationMode: 'advanced', layout: device });
    const forA = buildLayoutInput({ familyProfiles: [{ id: 'a' }, { id: 'b' }], activeProfileId: 'a' }, { presentationMode: 'advanced', layout: device });
    expect(resolveModuleLayout(forB.saved, 'music').mode).toBe('phone');
    expect(resolveShellLayout(forB.saved).mode).toBe('simple');
    expect(resolveModuleLayout(forA.saved, 'music').mode).toBe('advanced');
  });

  it('never fails on malformed stored state and drops anything unsafe (UX-24-N1)', () => {
    for (const garbage of [null, 42, 'x', [], { contexts: 'no' }, { contexts: { default: { moduleOverrides: [1], customizations: { 'a::b::c': {} }, computer: { sidebarWidth: 1e9, panelSizes: { x: Infinity } } } } }]) {
      const result = normalizeDeviceLayout(garbage);
      expect(result.version).toBe(1);
      for (const context of Object.values(result.contexts)) {
        expect(context.computer.sidebarWidth).toBeLessThanOrEqual(420);
        expect(Object.keys(context.customizations)).toEqual([]);
      }
    }
    const custom = normalizeCustomization({ preset: 'clean', show: ['ok.id', '<script>', 7], placement: { 'tasks.create': 'fab', bad: 'roof' }, onClick: 'alert(1)' });
    expect(custom).toEqual({ preset: 'clean', show: ['ok.id'], placement: { 'tasks.create': 'fab' } });
    expect(normalizeDeviceLayout({ contexts: { 'evil key': {} } }).contexts).toEqual({});
  });

  it('creates, exports and imports profiles with presentation preferences only (UX-24-K6)', () => {
    const state = input({ deviceDefault: 'phone', context: { ...emptyLayoutContext(), moduleOverrides: { lab: 'advanced' } } });
    const profile = createProfileFromCurrent(state, 'My Phone', 'lp_one', 'phone', NOW);
    expect(profile).toMatchObject({ name: 'My Phone', defaultMode: 'phone', moduleOverrides: { lab: 'advanced' }, deviceClass: 'phone' });
    const exported = exportLayoutProfile(profile, NOW);
    const text = JSON.stringify({ ...exported, profile: { ...exported.profile, syncAuthToken: 'secret', password: 'p' } });
    const { profile: imported, warnings } = importLayoutProfile(text, 'lp_two', NOW);
    expect(imported.id).toBe('lp_two');
    expect(JSON.stringify(imported)).not.toMatch(/secret|password/);
    expect(warnings).toEqual([]);
    expect(() => importLayoutProfile('{"format":"other"}', 'x')).toThrow(/not a Planaday layout profile/);
    expect(() => importLayoutProfile(JSON.stringify({ ...exported, version: 9 }), 'x')).toThrow(/newer version/);
    const future = importLayoutProfile(JSON.stringify({ ...exported, profile: { ...exported.profile, defaultMode: 'custom', moduleOverrides: { warp: 'phone' } } }), 'lp_three', NOW);
    expect(future.warnings.length).toBe(2);
    expect(normalizeLayoutProfiles([profile, profile, { id: 'builtin:x', name: 'Fake' }, { id: 'no name' }])).toHaveLength(1);
  });

  it('only recommends delivered layouts, never changing anything', () => {
    for (const preference of [undefined, 'simplicity', 'detail', 'menus', 'multitasking', 'touch', 'customization'] as const) {
      for (const width of [360, 900, 1920]) {
        const list = recommendLayouts({ platform: 'other', viewportWidth: width, coarsePointer: width < 600, preference });
        expect(list.length).toBeGreaterThan(0);
        for (const item of list) expect(item.reason.length).toBeGreaterThan(10);
        expect(list.every(item => ['simple', 'advanced', 'phone', 'game_menu', 'computer'].includes(item.mode))).toBe(true);
        expect(list.filter(item => !isDeliveredPresentationMode(item.mode)).every(item => ['game_menu', 'computer'].includes(item.mode))).toBe(true);
      }
    }
  });
});

describe('settings exposure choices (UX-24-F3)', () => {
  it('offers only the exposures modules render as described, and keeps reserved stored values', () => {
    expect([...OFFERED_SETTINGS_EXPOSURES].sort()).toEqual(['hidden', 'inline', 'sheet', 'shortcut']);
    for (const reserved of ['menu', 'tab', 'panel', 'header'] as const) {
      expect(OFFERED_SETTINGS_EXPOSURES.has(reserved)).toBe(false);
      expect(normalizeCustomization({ settingsExposure: reserved })?.settingsExposure).toBe(reserved);
    }
  });
});
