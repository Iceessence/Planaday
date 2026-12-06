// Prompt 2.4 (UX-24-E1–E3, UX-24-F3): how a module reaches its settings.
//
// By default a module shows one small Settings button that opens its page in the Settings Center; the configuration
// itself is no longer part of the module's content. A user can hide even that (the page stays reachable from
// Settings and the module menu), or expose chosen settings in a sheet or inline. Exposed settings are the registered
// settings, so they change the same values as the Settings Center.
//
// Phone layouts put the same entry in the module's own menu (useModuleSettingsEntry) instead of a separate button.
// A user may also add a Layout entry (UX-24-J6, off by default) that opens the module in the Layout Explorer.

import React, { Suspense, useEffect, useState } from 'react';
import { LayoutTemplate, Settings, SlidersHorizontal } from 'lucide-react';
import { layoutModuleForView, LAYOUT_MODULES, type LayoutModuleId } from '../../core/layout/layoutModules';
import { useModulePresentationContext } from '../../core/layout/modulePresentation';
import { settingDefinition, type SettingDefinition } from '../../core/registry/settingsRegistry';
import { useApp } from '../../core/AppContext';
import { ModalDialog } from './ModalDialog';
import { StateMessage, type SheetAction } from './Mobile';
import { SettingControl } from '../Settings/center/SettingControl';
import { MODULE_SETTINGS_PANELS, preloadModuleSettingsPanel } from '../Settings/center/modulePanels';
import { runWhenIdle } from './lazyWithPreload';
import { openSettingsTarget } from '../Settings/center/settingsNavigation';

function ExposedSetting({ setting }: { setting: SettingDefinition }) {
  if (setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel) {
    const Panel = MODULE_SETTINGS_PANELS[setting.control.panel.modulePanel];
    if (Panel) return <Suspense fallback={<StateMessage kind="loading" title="Loading…" />}><Panel /></Suspense>;
  }
  return <SettingControl setting={setting} showScope={false} />;
}

export interface ModuleSettingsEntry {
  module: LayoutModuleId;
  label: string;
  /** The module menu entry, or null when the user hid local settings access. */
  action: SheetAction | null;
  /** The exposed-settings sheet (rendered closed until the entry opens it). */
  dialog: React.ReactNode;
  /** Settings the user chose to show inline above the module content. */
  inline: React.ReactNode;
  /** The optional Layout entry (UX-24-J6), or null while the user has not turned it on for this module. */
  layoutAction: SheetAction | null;
}

/** The module's settings access as a menu entry plus the sheet or inline block it may need. */
export function useModuleSettingsEntry(moduleProp?: LayoutModuleId): ModuleSettingsEntry {
  const context = useModulePresentationContext();
  const { activeView } = useApp();
  const module = moduleProp ?? context?.module ?? layoutModuleForView(activeView).id;
  const label = LAYOUT_MODULES.find(item => item.id === module)?.label ?? 'Module';
  const customization = context?.module === module ? context.customization : {};
  const exposure = customization.settingsExposure ?? 'shortcut';
  const exposed = (customization.exposedSettings ?? []).map(id => settingDefinition(id)).filter((s): s is SettingDefinition => Boolean(s && s.module === module));
  const [open, setOpen] = useState(false);
  // The module is open, so its settings panel's code is usually loaded already. Preparing the panel lets the module's
  // settings page open without a loading flash (UX-24-O1).
  useEffect(() => runWhenIdle(() => preloadModuleSettingsPanel(module)), [module]);
  const openCenter = () => openSettingsTarget({ category: 'module_settings', module });
  const layoutAction: SheetAction | null = customization.layoutShortcut
    ? { id: `${module}.layout`, label: `${label} layout`, description: 'Compare, preview and change how this module looks', icon: <LayoutTemplate size={18} />, onSelect: () => openSettingsTarget({ category: 'layout_explorer', module }) }
    : null;

  if (exposure === 'hidden') return { module, label, action: null, dialog: null, inline: null, layoutAction };

  const inline = exposure === 'inline' && exposed.length ? (
    <section className="dp-card dp-stack dp-module-settings-inline" aria-label={`${label} settings`} data-testid="module-settings-inline">
      {exposed.map(setting => <ExposedSetting key={setting.id} setting={setting} />)}
      <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={openCenter}><Settings size={14} aria-hidden="true" /> All {label} settings</button>
    </section>
  ) : null;

  const useSheet = exposure !== 'shortcut' && exposure !== 'inline' && exposed.length > 0;
  const action: SheetAction = useSheet
    ? { id: `${module}.settings`, label: `${label} settings`, description: `${exposed.length} chosen setting${exposed.length === 1 ? '' : 's'} here, the rest in Settings`, icon: <SlidersHorizontal size={18} />, onSelect: () => setOpen(true) }
    : { id: `${module}.settings`, label: `${label} settings`, description: 'Opens this module’s page in Settings', icon: <Settings size={18} />, onSelect: openCenter };

  const dialog = useSheet ? (
    <ModalDialog open={open} sheet title={`${label} settings`} onClose={() => setOpen(false)} footer={(
      <>
        <button type="button" className="dp-btn" onClick={() => { setOpen(false); openCenter(); }}>All {label} settings</button>
        <button type="button" className="dp-btn dp-btn-primary" onClick={() => setOpen(false)}>Done</button>
      </>
    )}>
      <div className="dp-stack" data-testid="module-settings-sheet">
        {exposed.map(setting => <ExposedSetting key={setting.id} setting={setting} />)}
      </div>
    </ModalDialog>
  ) : null;

  return { module, label, action, dialog, inline, layoutAction };
}

export const ModuleSettingsAccess: React.FC<{ module?: LayoutModuleId; className?: string }> = ({ module: moduleProp, className }) => {
  const entry = useModuleSettingsEntry(moduleProp);
  const layoutButton = entry.layoutAction ? (
    <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={entry.layoutAction.onSelect} data-testid="module-layout-shortcut" aria-label={entry.layoutAction.label}>
      <LayoutTemplate size={14} aria-hidden="true" /> <span className="dp-module-settings-label">Layout</span>
    </button>
  ) : null;
  if (!entry.action) return layoutButton ? <div className={`dp-module-settings-access${className ? ` ${className}` : ''}`}>{layoutButton}</div> : null;
  if (entry.inline) return <div className={className}>{entry.inline}{layoutButton}</div>;
  if (!entry.dialog) {
    return (
      <div className={`dp-module-settings-access${className ? ` ${className}` : ''}`}>
        {layoutButton}
        <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={entry.action.onSelect} data-testid="module-settings-shortcut" aria-label={`${entry.label} settings`}>
          <Settings size={14} aria-hidden="true" /> <span className="dp-module-settings-label">Settings</span>
        </button>
      </div>
    );
  }
  return (
    <div className={`dp-module-settings-access${className ? ` ${className}` : ''}`}>
      {layoutButton}
      <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" aria-haspopup="dialog" onClick={entry.action.onSelect} data-testid="module-settings-sheet-button">
        <SlidersHorizontal size={14} aria-hidden="true" /> <span className="dp-module-settings-label">Settings</span>
      </button>
      {entry.dialog}
    </div>
  );
};
