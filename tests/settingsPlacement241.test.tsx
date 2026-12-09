// Prompt 2.4.1 (Checkpoint C): real settings placements. Every container is a distinct structure rendered by the shared
// ModuleSettingsHost; side columns fall back (stated, choice kept) in Phone and on narrow module areas; a container
// only holds the controls that fit it; values are the registry's own; the module's content stays mounted.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  state: {
    settings: {} as Record<string, unknown>,
    devicePrefs: { id: 'device-prefs' } as Record<string, unknown>,
    writes: [] as unknown[],
  },
}));
vi.mock('../src/core/AppContext', () => ({
  useApp: () => ({
    settings: app.state.settings,
    devicePrefs: app.state.devicePrefs,
    activeView: 'tasks',
    presentationMode: 'simple',
    patchSettings: async (patch: Record<string, unknown>) => { app.state.writes.push(patch); app.state.settings = { ...app.state.settings, ...patch }; },
    patchDevicePrefs: async (patch: Record<string, unknown>) => { app.state.writes.push(patch); },
    pushToast: () => undefined,
  }),
}));

import { createDefaultSettings } from '../src/core/db';
import {
  containersForControl, effectiveContainer, resolveSettingsPlacement, SETTINGS_CONTAINERS, SIDE_COLUMN_MIN_WIDTH, type SettingsContainer,
} from '../src/core/layout/settingsPlacement';
import { ModulePresentationProvider, type ModulePresentation } from '../src/core/layout/modulePresentation';
import type { ModuleCustomization } from '../src/core/layout/layoutPrefs';
import { settingDefinition } from '../src/core/registry/settingsRegistry';
import { __resetBackNavigationForTests, handleBack } from '../src/core/backNavigation';
import { ModuleSettingsHost } from '../src/components/Common/ModuleSettingsHost';
import { ModuleSettingsAccess, useModuleSettingsEntry } from '../src/components/Common/ModuleSettingsAccess';

const ROOT = path.resolve(__dirname, '..');
const controlOf = (id: string) => settingDefinition(id)?.control.kind;
const TOGGLE = 'tasks.display.estimates';
const SELECT = 'tasks.defaults.priority';
const NUMBER = 'tasks.defaults.estimate';
const PANEL = 'today.panel';

describe('placement model', () => {
  it('defines ten distinct containers, each with its own description and a structure in the host', () => {
    const ids = SETTINGS_CONTAINERS.map(container => container.id);
    expect(ids.sort()).toEqual(['dropdown', 'header', 'inline', 'menu', 'page', 'panel', 'sheet', 'sidebar', 'tab', 'toolbar']);
    expect(new Set(SETTINGS_CONTAINERS.map(container => container.description)).size).toBe(ids.length);
    // No alias: the host renders every container with its own test ID (and so its own structure).
    const host = readFileSync(path.join(ROOT, 'src/components/Common/ModuleSettingsHost.tsx'), 'utf8');
    for (const id of ids) {
      const testId = id === 'tab' ? 'module-settings-tabpanel' : `module-settings-${id}`;
      expect(host, id).toContain(`data-testid="${testId}"`);
      expect(host, id).toMatch(new RegExp(`ids\\('${id}'\\)`));
    }
  });

  it('keeps hidden and shortcut as access levels without containers', () => {
    expect(resolveSettingsPlacement({ settingsExposure: 'hidden', exposedSettings: [TOGGLE] }, { mode: 'simple', wide: true, controlOf }).access).toBe('hidden');
    expect(resolveSettingsPlacement({ exposedSettings: [TOGGLE] }, { mode: 'simple', wide: true, controlOf }).access).toBe('shortcut');
    // A container with nothing chosen behaves as the shortcut (5.1.6 behavior).
    expect(resolveSettingsPlacement({ settingsExposure: 'sheet' }, { mode: 'simple', wide: true, controlOf }).access).toBe('shortcut');
  });

  it('places each setting in the module container or its own, in the user order [contract:settings.placement.ownContainer]', () => {
    const resolved = resolveSettingsPlacement({
      settingsExposure: 'header', exposedSettings: [SELECT, TOGGLE, NUMBER], settingPlacement: { [TOGGLE]: 'menu', [NUMBER]: 'sidebar' },
    }, { mode: 'advanced', wide: true, controlOf });
    expect(resolved.access).toBe('containers');
    expect(resolved.byContainer).toEqual({ header: [SELECT], menu: [TOGGLE], sidebar: [NUMBER] });
    expect(resolved.onDemand).toEqual(['menu']);
  });

  it('never shows a setting the module may not expose, or one twice', () => {
    const resolved = resolveSettingsPlacement({ settingsExposure: 'sheet', exposedSettings: [TOGGLE, 'notes.editor.font', 'nope.setting', TOGGLE] },
      { mode: 'simple', wide: true, controlOf: id => (id.startsWith('tasks.') ? controlOf(id) : undefined) });
    expect(resolved.byContainer).toEqual({ sheet: [TOGGLE] });
  });

  it('falls back from side columns in Phone and on narrow areas, keeping the requested container', () => {
    expect(effectiveContainer('sidebar', 'phone', true)).toEqual({ container: 'tab', fallback: 'mode' });
    expect(effectiveContainer('panel', 'phone', true)).toEqual({ container: 'sheet', fallback: 'mode' });
    expect(effectiveContainer('panel', 'computer', false)).toEqual({ container: 'sheet', fallback: 'narrow' });
    expect(effectiveContainer('panel', 'computer', true)).toEqual({ container: 'panel' });
    const resolved = resolveSettingsPlacement({ settingsExposure: 'sidebar', exposedSettings: [TOGGLE] }, { mode: 'phone', wide: true, controlOf });
    expect(resolved.placed).toEqual([{ id: TOGGLE, container: 'tab', requested: 'sidebar', fallback: 'mode' }]);
    expect(SIDE_COLUMN_MIN_WIDTH).toBeGreaterThanOrEqual(700);
  });

  it('holds only the controls that fit a container; the rest go to the sheet with a stated reason', () => {
    expect(containersForControl('toggle')).toContain('menu');
    expect(containersForControl('number')).not.toContain('menu');
    expect(containersForControl('panel')).not.toEqual(expect.arrayContaining(['header']));
    const resolved = resolveSettingsPlacement({ settingsExposure: 'menu', exposedSettings: [TOGGLE, NUMBER] }, { mode: 'simple', wide: true, controlOf });
    expect(resolved.byContainer).toEqual({ menu: [TOGGLE], sheet: [NUMBER] });
    expect(resolved.placed[1]).toMatchObject({ id: NUMBER, requested: 'menu', fallback: 'control' });
    expect(resolved.onDemand).toEqual(['menu', 'sheet']);
    const panelInHeader = resolveSettingsPlacement({ settingsExposure: 'header', exposedSettings: [PANEL] }, { mode: 'simple', wide: true, controlOf });
    expect(panelInHeader.byContainer).toEqual({ sheet: [PANEL] });
  });
});

// ── Host rendering ──────────────────────────────────────────────────────────────────────────────────────────────────

let container: HTMLDivElement;
let root: Root;

function presentation(customization: ModuleCustomization, mode: ModulePresentation['mode'] = 'advanced'): ModulePresentation {
  return { view: 'tasks', module: 'tasks', mode, source: 'default', skipped: [], shellMode: mode, customization } as unknown as ModulePresentation;
}

const Content: React.FC = () => {
  const [draft, setDraft] = React.useState('');
  return <div data-testid="module-content"><input aria-label="Draft" value={draft} onChange={event => setDraft(event.target.value)} /></div>;
};

async function mount(customization: ModuleCustomization, mode: ModulePresentation['mode'] = 'advanced', extra?: React.ReactNode) {
  await act(async () => {
    root.render(
      <ModulePresentationProvider value={presentation(customization, mode)}>
        <ModuleSettingsHost>{extra}<Content /></ModuleSettingsHost>
      </ModulePresentationProvider>,
    );
  });
}

const q = (selector: string) => container.querySelector(selector) as HTMLElement | null;
const testId = (id: string) => q(`[data-testid="${id}"]`);

beforeEach(() => {
  if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
  }
  app.state.settings = createDefaultSettings() as unknown as Record<string, unknown>;
  app.state.writes = [];
  __resetBackNavigationForTests();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('ModuleSettingsHost', () => {
  it('adds no markup for the default shortcut or for hidden settings', async () => {
    await mount({});
    expect(testId('module-settings-host')).toBeNull();
    expect(testId('module-content')).not.toBeNull();
    await mount({ settingsExposure: 'hidden', exposedSettings: [TOGGLE] });
    expect(testId('module-settings-host')).toBeNull();
  });

  it('renders always-visible containers: inline card, header row, sticky toolbar', async () => {
    await mount({ settingsExposure: 'inline', exposedSettings: [TOGGLE], settingPlacement: { [SELECT]: 'header', [NUMBER]: 'toolbar' } });
    await mount({ settingsExposure: 'inline', exposedSettings: [TOGGLE, SELECT, NUMBER], settingPlacement: { [SELECT]: 'header', [NUMBER]: 'toolbar' } });
    expect(testId('module-settings-inline')?.querySelector(`[data-setting-id="${TOGGLE}"]`)).not.toBeNull();
    expect(testId('module-settings-header')?.getAttribute('role')).toBe('group');
    expect(testId('module-settings-header')?.querySelector(`[data-setting-id="${SELECT}"].compact`)).not.toBeNull();
    const toolbar = testId('module-settings-toolbar');
    expect(toolbar?.getAttribute('role')).toBe('toolbar');
    expect(toolbar?.querySelector(`[data-setting-id="${NUMBER}"]`)).not.toBeNull();
    // No on-demand container, so no Settings trigger.
    expect(q('[data-testid^="module-settings-trigger-"]')).toBeNull();
  });

  it('opens a real menu of switches and choices that writes the registry value [contract:settings.placement.ownContainer:presentation,persistence]', async () => {
    await mount({ settingsExposure: 'menu', exposedSettings: [TOGGLE, SELECT] });
    const trigger = testId('module-settings-trigger-menu')!;
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await act(async () => trigger.click());
    const menu = testId('module-settings-menu')!;
    expect(menu.getAttribute('role')).toBe('menu');
    const checkbox = menu.querySelector('[role="menuitemcheckbox"]') as HTMLElement;
    expect(checkbox.getAttribute('data-setting-id')).toBe(TOGGLE);
    expect(menu.querySelectorAll('[role="menuitemradio"]').length).toBe(5);
    const before = checkbox.getAttribute('aria-checked') === 'true';
    await act(async () => checkbox.click());
    const written = app.state.writes.at(-1) as { modulePrefs?: { showTaskEstimates?: boolean } };
    expect(written.modulePrefs?.showTaskEstimates).toBe(!before);
    await act(async () => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(testId('module-settings-menu')).toBeNull();
  });

  it('opens a non-modal dropdown that leaves the module in place', async () => {
    await mount({ settingsExposure: 'dropdown', exposedSettings: [NUMBER] });
    await act(async () => testId('module-settings-trigger-dropdown')!.click());
    const dropdown = testId('module-settings-dropdown')!;
    expect(dropdown.getAttribute('role')).toBe('dialog');
    expect(dropdown.getAttribute('aria-modal')).toBe('false');
    expect((testId('module-content')!.closest('[hidden]'))).toBeNull();
    await act(async () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(testId('module-settings-dropdown')).toBeNull();
  });

  it('keeps the content mounted behind a Settings tab and returns with Back', async () => {
    await mount({ settingsExposure: 'tab', exposedSettings: [TOGGLE] });
    const input = container.querySelector('input[aria-label="Draft"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'unsaved words');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs.length).toBe(2);
    await act(async () => (tabs[1] as HTMLElement).click());
    expect(testId('module-settings-tabpanel')?.hidden).toBe(false);
    expect(q('.dp-msh-content')?.hidden).toBe(true);
    let handled = false;
    await act(async () => { handled = handleBack(); });
    expect(handled).toBe(true);
    expect(q('.dp-msh-content')?.hidden).toBe(false);
    expect((container.querySelector('input[aria-label="Draft"]') as HTMLInputElement).value).toBe('unsaved words');
  });

  it('opens a secondary page with Back to the module, content still mounted', async () => {
    await mount({ settingsExposure: 'page', exposedSettings: [TOGGLE] });
    await act(async () => testId('module-settings-trigger-page')!.click());
    expect(testId('module-settings-page')).not.toBeNull();
    expect(q('.dp-msh-content')?.hidden).toBe(true);
    expect(testId('module-content')).not.toBeNull();
    await act(async () => { handleBack(); });
    expect(testId('module-settings-page')).toBeNull();
    expect(q('.dp-msh-content')?.hidden).toBe(false);
  });

  it('shows a start-side sidebar and a collapsible end-side panel on wide areas', async () => {
    await mount({ settingsExposure: 'sidebar', exposedSettings: [TOGGLE, SELECT], settingPlacement: { [SELECT]: 'panel' } });
    const host = testId('module-settings-host')!;
    expect(host.firstElementChild?.getAttribute('data-testid')).toBe('module-settings-sidebar');
    expect(host.lastElementChild?.getAttribute('data-testid')).toBe('module-settings-panel');
    const collapse = testId('module-settings-panel')!.querySelector('button[aria-expanded]') as HTMLElement;
    await act(async () => collapse.click());
    expect(testId('module-settings-panel')?.getAttribute('data-open')).toBe('false');
  });

  it('moves side columns into their fallback in Phone and on narrow areas, saying why', async () => {
    await mount({ settingsExposure: 'panel', exposedSettings: [TOGGLE] }, 'phone');
    expect(testId('module-settings-panel')).toBeNull();
    await act(async () => testId('module-settings-trigger-sheet')!.click());
    expect(document.querySelector('[data-testid="module-settings-fallback"]')?.textContent).toMatch(/no side columns/);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 600 });
    await act(async () => root.unmount());
    root = createRoot(container);
    await mount({ settingsExposure: 'sidebar', exposedSettings: [TOGGLE] }, 'computer');
    expect(testId('module-settings-sidebar')).toBeNull();
    expect(testId('module-settings-tabs')).not.toBeNull();
  });

  it('hides the module shortcut button while the host shows containers, without a second Settings button', async () => {
    await mount({}, 'advanced', <ModuleSettingsAccess module="tasks" />);
    expect(testId('module-settings-shortcut')).not.toBeNull();
    await mount({ settingsExposure: 'sheet', exposedSettings: [TOGGLE] }, 'advanced', <ModuleSettingsAccess module="tasks" />);
    expect(testId('module-settings-shortcut')).toBeNull();
    expect(container.querySelectorAll('[data-testid^="module-settings-trigger-"]').length).toBe(1);
  });

  it('offers every container in the host for the same exposed setting', async () => {
    for (const id of SETTINGS_CONTAINERS.map(item => item.id) as SettingsContainer[]) {
      await mount({ settingsExposure: id, exposedSettings: [TOGGLE] });
      expect(testId('module-settings-host'), id).not.toBeNull();
    }
  });

  it('keeps host on-demand triggers visible in non-Phone modes when useModuleSettingsEntry is called unconditionally', async () => {
    const HookCaller: React.FC<{ claim?: boolean }> = ({ claim }) => {
      useModuleSettingsEntry('tasks', claim === undefined ? undefined : { claim });
      return <ModuleSettingsAccess module="tasks" />;
    };
    for (const mode of ['simple', 'advanced', 'game_menu', 'computer'] as const) {
      for (const id of ['menu', 'dropdown', 'sheet', 'page'] as const) {
        await mount({ settingsExposure: id, exposedSettings: [TOGGLE] }, mode, <HookCaller />);
        expect(testId(`module-settings-trigger-${id}`), `${mode}:${id}`).not.toBeNull();
      }
    }
    // In Phone mode the screen puts settingsEntry.actions in its own menu, so the host suppresses duplicate triggers.
    await mount({ settingsExposure: 'sheet', exposedSettings: [TOGGLE] }, 'phone', <HookCaller />);
    expect(testId('module-settings-trigger-sheet')).toBeNull();
    // Callers with a desktop overflow menu may opt into claiming explicitly.
    await mount({ settingsExposure: 'sheet', exposedSettings: [TOGGLE] }, 'computer', <HookCaller claim />);
    expect(testId('module-settings-trigger-sheet')).toBeNull();
  });
});
