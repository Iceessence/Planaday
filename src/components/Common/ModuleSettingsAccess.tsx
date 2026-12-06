// Prompt 2.4 (UX-24-E1–E3, UX-24-F3): how a module reaches its settings.
//
// By default a module shows one small Settings button that opens its page in the Settings Center; the configuration
// itself is no longer part of the module's content. A user can hide even that (the page stays reachable from
// Settings and the module menu), or expose chosen settings in a sheet or inline. Exposed settings are the registered
// settings, so they change the same values as the Settings Center.

import React, { Suspense, useState } from 'react';
import { Settings, SlidersHorizontal } from 'lucide-react';
import { layoutModuleForView, LAYOUT_MODULES, type LayoutModuleId } from '../../core/layout/layoutModules';
import { useModulePresentationContext } from '../../core/layout/modulePresentation';
import { settingDefinition, type SettingDefinition } from '../../core/registry/settingsRegistry';
import { useApp } from '../../core/AppContext';
import { ModalDialog } from './ModalDialog';
import { StateMessage } from './Mobile';
import { SettingControl } from '../Settings/center/SettingControl';
import { MODULE_SETTINGS_PANELS } from '../Settings/center/modulePanels';
import { openSettingsTarget } from '../Settings/center/settingsNavigation';

function ExposedSetting({ setting }: { setting: SettingDefinition }) {
  if (setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel) {
    const Panel = MODULE_SETTINGS_PANELS[setting.control.panel.modulePanel];
    if (Panel) return <Suspense fallback={<StateMessage kind="loading" title="Loading…" />}><Panel /></Suspense>;
  }
  return <SettingControl setting={setting} showScope={false} />;
}

export const ModuleSettingsAccess: React.FC<{ module?: LayoutModuleId; className?: string }> = ({ module: moduleProp, className }) => {
  const context = useModulePresentationContext();
  const { activeView } = useApp();
  const module = moduleProp ?? context?.module ?? layoutModuleForView(activeView).id;
  const label = LAYOUT_MODULES.find(item => item.id === module)?.label ?? 'Module';
  const customization = context?.module === module ? context.customization : {};
  const exposure = customization.settingsExposure ?? 'shortcut';
  const exposed = (customization.exposedSettings ?? []).map(id => settingDefinition(id)).filter((s): s is SettingDefinition => Boolean(s && s.module === module));
  const [open, setOpen] = useState(false);
  const openCenter = () => openSettingsTarget({ category: 'module_settings', module });

  if (exposure === 'hidden') return null;

  if (exposure === 'inline' && exposed.length) {
    return (
      <section className={`dp-card dp-stack dp-module-settings-inline${className ? ` ${className}` : ''}`} aria-label={`${label} settings`} data-testid="module-settings-inline">
        {exposed.map(setting => <ExposedSetting key={setting.id} setting={setting} />)}
        <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={openCenter}><Settings size={14} aria-hidden="true" /> All {label} settings</button>
      </section>
    );
  }

  if (exposure === 'shortcut' || !exposed.length) {
    return (
      <div className={`dp-module-settings-access${className ? ` ${className}` : ''}`}>
        <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={openCenter} data-testid="module-settings-shortcut" aria-label={`${label} settings`}>
          <Settings size={14} aria-hidden="true" /> <span className="dp-module-settings-label">Settings</span>
        </button>
      </div>
    );
  }

  return (
    <div className={`dp-module-settings-access${className ? ` ${className}` : ''}`}>
      <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="module-settings-sheet-button">
        <SlidersHorizontal size={14} aria-hidden="true" /> <span className="dp-module-settings-label">Settings</span>
      </button>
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
    </div>
  );
};
