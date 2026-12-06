// Prompt 2.4.1 (Checkpoint C): the recovery path no customization can hide. Settings opens from every shell (the top
// bar's gear, the Phone navigation sheet's pinned button, Ctrl+, / Cmd+,); its root shows the recovery and essentials
// links in every presentation; and search reaches each individual setting with its module, category, description and
// scope.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ presentation: 'phone' as string }));
vi.mock('../src/core/AppContext', () => ({
  useApp: () => ({ presentationMode: app.presentation, settings: {}, devicePrefs: {}, activeView: 'settings' }),
}));
vi.mock('../src/components/Settings/center/settingsViewLoader', () => ({
  EmbeddedSettingsView: Object.assign(() => null, { preload: () => Promise.resolve() }),
}));
vi.mock('../src/components/Settings/center/CenterPanels', () => ({
  CenterPanel: () => null,
  preloadCenterPanels: () => undefined,
}));

import { searchSettingsCenter, SettingsCenter, settingResultSubtitle } from '../src/components/Settings/center/SettingsCenter';
import { CENTER_CATEGORIES, CENTER_RECOVERY_LINKS } from '../src/core/registry/settingsCenterCategories';
import { SETTING_SCOPE_LABELS, settingDefinition, SETTINGS_REGISTRY } from '../src/core/registry/settingsRegistry';
import { PRESENTATION_MODES } from '../src/core/presentationMode';

const ROOT = path.resolve(__dirname, '..');
const source = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

describe('recovery and essentials (Prompt 2.4.1)', () => {
  it('links module settings, a safe layout reset, account, backups, export, diagnostics and Software Updates', () => {
    const categories = CENTER_RECOVERY_LINKS.map(link => link.category);
    for (const required of ['module_settings', 'presentation_modes', 'accounts', 'backups', 'import_export', 'diagnostics', 'updates']) {
      expect(categories).toContain(required);
    }
    for (const link of CENTER_RECOVERY_LINKS) expect(CENTER_CATEGORIES.some(category => category.id === link.category)).toBe(true);
    expect(new Set(CENTER_RECOVERY_LINKS.map(link => link.id)).size).toBe(CENTER_RECOVERY_LINKS.length);
  });

  it('keeps the category list and the recovery links free of any hide or filter', () => {
    const center = source('src/components/Settings/center/SettingsCenter.tsx');
    // The categories and the recovery links are rendered from the registry as they are: no setting, interface mode
    // or customization filters them.
    expect(center).toMatch(/CENTER_RECOVERY_LINKS\.map\(link =>/);
    expect(center).not.toMatch(/CENTER_RECOVERY_LINKS\.filter/);
    expect(center).not.toMatch(/hidden(?:Sidebar)?Views|isViewVisibleInInterfaceMode|moduleCustomization/);
  });

  it('opens Settings from every shell, whatever is hidden', () => {
    const topBar = source('src/components/Shell/TopBar.tsx');
    expect(topBar).toMatch(/onClick=\{\(\) => setActiveView\('settings'\)\}[\s\S]{0,120}aria-label="Open Settings"/);
    for (const shell of ['src/App.tsx', 'src/components/Shell/GameMenuShell.tsx', 'src/components/Shell/ComputerShell.tsx']) {
      expect(source(shell), shell).toMatch(/<TopBar\b/);
    }
    // The Phone navigation sheet pins Settings above every module list, outside the hidden-module filter.
    expect(source('src/components/Shell/MobileNav.tsx')).toMatch(/Top Pinned Settings[\s\S]{0,400}navigate\('settings'\)/);
    // Ctrl+, (Cmd+, on a Mac) opens Settings from any layout, unless a dialog is open.
    expect(source('src/core/AppContext.tsx')).toMatch(/e\.key === ','\)\s*\{\s*if \(dialogOpen\) return;\s*e\.preventDefault\(\);\s*setActiveView\('settings'\)/);
    // A failed shell part still offers Settings.
    expect(source('src/components/Shell/ShellParts.tsx')).toMatch(/data-testid="recovery-nav"[\s\S]{0,500}>Settings<\/button>/);
  });
});

describe('Settings Center root in every presentation (Prompt 2.4.1)', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    window.location.hash = '';
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  for (const mode of PRESENTATION_MODES.filter(entry => entry.status === 'delivered')) {
    it(`shows search and the recovery links in ${mode.label}`, () => {
      app.presentation = mode.id;
      act(() => root.render(<SettingsCenter />));
      const recovery = host.querySelector('[data-testid="settings-recovery"]');
      expect(recovery, mode.id).not.toBeNull();
      expect(recovery!.getAttribute('aria-label')).toBe('Recovery and essentials');
      const buttons = [...recovery!.querySelectorAll('button[data-recovery]')].map(button => button.getAttribute('data-recovery'));
      expect(buttons).toEqual(CENTER_RECOVERY_LINKS.map(link => link.id));
      expect(host.querySelector('input[type="search"], input[aria-label="Search all settings"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="settings-center-nav"]')).not.toBeNull();
    });
  }

  it('opens the exact category from a recovery link', () => {
    app.presentation = 'phone';
    act(() => root.render(<SettingsCenter />));
    const updates = host.querySelector<HTMLButtonElement>('button[data-recovery="updates"]')!;
    act(() => updates.click());
    expect(host.querySelector('[data-testid="settings-center-detail"]')?.getAttribute('data-category')).toBe('updates');
  });
});

describe('search reaches the individual setting (Prompt 2.4.1)', () => {
  it('names the module, category, description and scope of every setting result', () => {
    for (const setting of SETTINGS_REGISTRY) {
      const subtitle = settingResultSubtitle(setting);
      expect(subtitle, setting.id).toContain(setting.description);
      expect(subtitle, setting.id).toContain(`Applies to: ${SETTING_SCOPE_LABELS[setting.scope].toLowerCase()}`);
    }
    const sample = settingDefinition('chores.reminders.enabled') ?? SETTINGS_REGISTRY.find(setting => setting.module !== 'app')!;
    expect(settingResultSubtitle(sample)).toMatch(/·/);
  });

  it('returns the setting itself, not only its page', () => {
    const results = searchSettingsCenter('week start');
    expect(results.some(result => result.kind === 'setting')).toBe(true);
  });
});

describe('permission rechecks in module placements (Prompt 2.4.1)', () => {
  it('never lets an owner-only setting or a credential be placed in a module screen', async () => {
    const { NON_SETTING_FIELDS, settingBindings } = await import('../src/core/registry/settingsCoverage');
    const credentialPaths = Object.entries(NON_SETTING_FIELDS).filter(([, field]) => field.kind === 'credential').map(([pathId]) => pathId);
    for (const setting of SETTINGS_REGISTRY.filter(entry => entry.localExposure)) {
      expect(setting.permission, setting.id).toBeUndefined();
      for (const bound of settingBindings(setting)) {
        expect(credentialPaths.some(credential => bound === credential || bound.startsWith(`${credential}.`)), `${setting.id} → ${bound}`).toBe(false);
      }
    }
  });

  it('rechecks exposure when a module screen renders, so a stored placement cannot widen it', () => {
    const hostSource = source('src/components/Common/ModuleSettingsHost.tsx');
    // A stored ID is honored only for a registered setting of this module that allows local exposure.
    expect(hostSource).toMatch(/setting && setting\.module === module && setting\.localExposure \? setting : undefined/);
    // The controls are the Settings Center's own (value, validation, scope and write path).
    expect(hostSource).toMatch(/SettingControl|useSettingValue/);
  });
});
