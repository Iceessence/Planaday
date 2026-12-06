// Prompt 2.4 (UX-24-L3, UX-24-L11, UX-24-L14, UX-24-L15): the presentation registry behind the Layout Explorer stays
// complete, specific to each module, and true to what the app registers.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from '../src/core/db';
import { isViewVisibleInInterfaceMode } from '../src/core/interfaceMode';
import { LAYOUT_MODULES } from '../src/core/layout/layoutModules';
import { MODULES_WITH_SUMMARIES } from '../src/core/layout/moduleSummaries';
import { PHONE_MODULE_MATRIX } from '../src/core/phoneModeMatrix';
import { PRESENTATION_MODES } from '../src/core/presentationMode';
import { ACTION_REGISTRY } from '../src/core/registry/actionRegistry';
import {
  ASPECTS, comparisonEntry, differingAspects, hasModuleFacts, MODE_PROFILES, moduleLevelModes, searchComparisons, simpleAvailability,
} from '../src/core/registry/presentationRegistry';
import { WIDGET_REGISTRY } from '../src/core/registry/widgetRegistry';
import type { AppSettings, NavView } from '../src/core/types';

const delivered = PRESENTATION_MODES.filter(mode => mode.status === 'delivered').map(mode => mode.id);
const planned = PRESENTATION_MODES.filter(mode => mode.status === 'planned').map(mode => mode.id);

describe('Prompt 2.4 Layout Explorer comparison ledger', () => {
  it('describes every module in every one of the seven modes, every aspect', () => {
    expect(PRESENTATION_MODES).toHaveLength(7);
    for (const mode of PRESENTATION_MODES) expect(MODE_PROFILES[mode.id].purpose.length).toBeGreaterThan(20);
    for (const module of LAYOUT_MODULES) {
      expect(hasModuleFacts(module.id), module.id).toBe(true);
      for (const mode of PRESENTATION_MODES) {
        const entry = comparisonEntry(module.id, mode.id);
        for (const aspect of ASPECTS) expect(entry.aspects[aspect.id]?.trim().length, `${module.id} ${mode.id} ${aspect.id}`).toBeGreaterThan(5);
        expect(entry.headline.length).toBeGreaterThan(3);
      }
    }
    expect(ASPECTS).toHaveLength(16);
  });

  it('never repeats one description across modules', () => {
    for (const mode of delivered) {
      for (const aspect of ['mainScreen', 'createEdit', 'differences', 'customization'] as const) {
        const texts = LAYOUT_MODULES.map(module => comparisonEntry(module.id, mode).aspects[aspect]);
        expect(new Set(texts).size, `${mode} ${aspect}`).toBe(texts.length);
      }
    }
  });

  it('marks Minimalist and Custom as planned and never as available', () => {
    for (const module of LAYOUT_MODULES) {
      for (const mode of planned) {
        const entry = comparisonEntry(module.id, mode);
        expect(entry.status).toBe('planned');
        expect(entry.aspects.mainScreen).toMatch(/Planned for Prompt 2\.[56]/);
        expect(entry.aspects.mainScreen).toMatch(/Not available yet/);
        expect(entry.actions).toEqual([]);
      }
    }
  });

  it('claims only registered actions, widgets and summaries', () => {
    const actionIds = new Set(ACTION_REGISTRY.map(action => action.id));
    const widgetIds = new Set(WIDGET_REGISTRY.map(widget => widget.id));
    for (const module of LAYOUT_MODULES) {
      for (const mode of delivered) {
        const entry = comparisonEntry(module.id, mode);
        for (const id of entry.actions) expect(actionIds.has(id), id).toBe(true);
        for (const id of entry.widgets) expect(widgetIds.has(id), id).toBe(true);
        // Every action label the text names belongs to this module.
        for (const action of ACTION_REGISTRY.filter(candidate => candidate.module !== module.id)) {
          if (entry.aspects.primaryActions.includes(`${action.label} as quick`)) throw new Error(`${module.id} names ${action.id}`);
        }
      }
      const gm = comparisonEntry(module.id, 'game_menu');
      expect(gm.aspects.mainScreen.includes('live summary'), module.id).toBe(MODULES_WITH_SUMMARIES.has(module.id));
    }
    // The summary set matches the summaries moduleSummary actually computes.
    const source = readFileSync(path.join(__dirname, '../src/core/layout/moduleSummaries.ts'), 'utf8');
    const body = source.slice(source.indexOf('export function moduleSummary('));
    const cases = new Set(Array.from(body.matchAll(/case '([a-z_]+)'/g), match => match[1]));
    expect(cases).toEqual(new Set(MODULES_WITH_SUMMARIES));
  });

  it('uses each module’s real Phone layout', () => {
    for (const module of LAYOUT_MODULES) {
      const first = PHONE_MODULE_MATRIX[module.views[0] as NavView];
      const entry = comparisonEntry(module.id, 'phone');
      if (first.redesign) {
        // Prompt 2.4: a purpose-designed Phone screen is described as itself.
        expect(entry.aspects.mainScreen).toContain(first.redesign.slice(1, 40));
        expect(entry.aspects.status).toContain('Prompt 2.4');
        continue;
      }
      const scope = first.scope.replace(/\s*\(2\.\d\)/g, '');
      expect(entry.aspects.mainScreen).toContain(scope.charAt(0).toUpperCase() + scope.slice(1, 40));
      expect(entry.aspects.status).toContain(`(${first.layout})`);
      expect(entry.aspects.status).toContain('not built yet');
    }
  });

  it('agrees with what Simple actually shows', () => {
    const simple: AppSettings = { ...createDefaultSettings(), interfaceMode: 'simple', simpleModeOverrides: {} };
    for (const module of LAYOUT_MODULES) {
      if (module.id === 'shared' || module.id === 'custom_tab') continue;
      const view = module.views[0] as NavView;
      const availability = simpleAvailability(module.id);
      const visible = isViewVisibleInInterfaceMode(simple, view, module.moduleId);
      expect(visible, module.id).toBe(availability.shown !== 'when_switched_on');
      if (availability.unlockedBy) {
        const unlocked: AppSettings = {
          ...simple, simpleModeOverrides: { [availability.unlockedBy]: true },
          ...(module.moduleId ? { enabledModules: { ...simple.enabledModules, [module.moduleId]: true } } : {}),
          ...(module.id === 'ai_assistant' ? { aiEnabled: true } : {}),
        };
        expect(isViewVisibleInInterfaceMode(unlocked, view, module.moduleId), `${module.id} via ${availability.unlockedBy}`).toBe(true);
      }
      expect(comparisonEntry(module.id, 'simple').status).toBe(availability.shown === 'when_switched_on' ? 'hidden_in_simple' : 'delivered');
    }
  });

  it('says the Game Menu and Computer frame the Advanced screen rather than claiming a new module design', () => {
    for (const module of LAYOUT_MODULES) {
      for (const mode of ['game_menu', 'computer'] as const) {
        const entry = comparisonEntry(module.id, mode);
        expect(entry.status).toBe('delivered_frame');
        expect(entry.aspects.status).toMatch(/the module screen inside is the Advanced screen/);
      }
    }
    expect(moduleLevelModes().sort()).toEqual([...delivered].sort());
  });

  it('shows only the aspects that differ', () => {
    expect(differingAspects('music', ['advanced', 'advanced'])).toEqual([]);
    const differ = differingAspects('music', ['advanced', 'phone']);
    expect(differ).toContain('mainScreen');
    expect(differ).toContain('navigation');
    expect(differ.length).toBeLessThan(ASPECTS.length + 1);
  });

  it('answers capability questions offline', () => {
    const top = (query: string, n = 8) => searchComparisons(query).slice(0, n);
    expect(top('Which Music layout has a visible queue?').every(hit => hit.module === 'music')).toBe(true);
    expect(top('Which Music layout has a visible queue?').length).toBeGreaterThan(0);
    expect(top('Which Notes layout uses multiple panes?').some(hit => hit.module === 'notes' && hit.mode === 'computer')).toBe(true);
    expect(top('Which layout minimizes settings clutter?', 60).some(hit => hit.mode === 'simple')).toBe(true);
    expect(top('Which Chores layout emphasizes rooms?').every(hit => hit.module === 'chores')).toBe(true);
    expect(top('Which layout supports controller navigation?', 20).every(hit => hit.mode === 'game_menu')).toBe(true);
    expect(searchComparisons('')).toEqual([]);
  });
});
