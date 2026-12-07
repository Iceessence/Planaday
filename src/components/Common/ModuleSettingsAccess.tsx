// Prompt 2.4 (UX-24-E1–E3, UX-24-F3) and 2.4.1 (Checkpoint C): how a module reaches its settings.
//
// By default a module shows one small Settings button that opens its page in the Settings Center; the configuration
// itself is not part of the module's content. A user can hide even that (the page stays reachable from Settings,
// search and the module menu), or show chosen settings inside the module in a container of their choice. Since
// Prompt 2.4.1 those containers are rendered by the shared ModuleSettingsHost in the module stage, for every module,
// and this component only renders the default shortcut and the optional Layout entry (UX-24-J6, off by default).
//
// Phone layouts put the same entries in the module's own menu (useModuleSettingsEntry) instead of separate buttons;
// that menu then opens the host's containers, so there is never a second Settings button.

import React, { useEffect } from 'react';
import { LayoutTemplate, Settings, SlidersHorizontal } from 'lucide-react';
import { layoutModuleForView, LAYOUT_MODULES, type LayoutModuleId } from '../../core/layout/layoutModules';
import { useModulePresentationContext } from '../../core/layout/modulePresentation';
import { settingsContainer } from '../../core/layout/settingsPlacement';
import { useApp } from '../../core/AppContext';
import type { SheetAction } from './Mobile';
import { preloadModuleSettingsPanel } from '../Settings/center/modulePanels';
import { runWhenIdle } from './lazyWithPreload';
import { openSettingsTarget } from '../Settings/center/settingsNavigation';
import { useClaimSettingsTrigger, useModuleSettingsHost } from './ModuleSettingsHost';

export { ExposedSetting } from './ModuleSettingsHost';

export interface ModuleSettingsEntry {
  module: LayoutModuleId;
  label: string;
  /** The module menu entry, or null when the user hid local settings access. */
  action: SheetAction | null;
  /** Every settings entry for the module menu: one per on-demand container the user chose (Prompt 2.4.1). */
  actions: SheetAction[];
  /** Kept for compatibility: the host renders every container, so this is always null. */
  dialog: React.ReactNode;
  /** Kept for compatibility: the host renders inline settings, so this is always null. */
  inline: React.ReactNode;
  /** The optional Layout entry (UX-24-J6), or null while the user has not turned it on for this module. */
  layoutAction: SheetAction | null;
}

/** The module's settings access as module menu entries. The containers themselves are the host's. */
export function useModuleSettingsEntry(
  moduleProp?: LayoutModuleId,
  options?: { claim?: boolean },
): ModuleSettingsEntry {
  const context = useModulePresentationContext();
  const { activeView } = useApp();
  const module = moduleProp ?? context?.module ?? layoutModuleForView(activeView).id;
  const label = LAYOUT_MODULES.find(item => item.id === module)?.label ?? 'Module';
  const customization = context?.module === module ? context.customization : {};
  const hostAny = useModuleSettingsHost();
  const host = hostAny?.module === module ? hostAny : null;
  const resolution = host?.resolution;
  // Claim the host's on-demand triggers only when this screen actually renders `actions` inside its own menu
  // (today, the redesigned Phone presentations; non-Phone modes let ModuleSettingsHost show its own triggers).
  const shouldClaim = options?.claim ?? context?.mode === 'phone';
  useClaimSettingsTrigger(host, Boolean(shouldClaim && resolution?.onDemand.length));
  // The module is open, so its settings panel's code is usually loaded already. Preparing the panel lets the module's
  // settings page open without a loading flash (UX-24-O1).
  useEffect(() => runWhenIdle(() => preloadModuleSettingsPanel(module)), [module]);
  const openCenter = () => openSettingsTarget({ category: 'module_settings', module });
  const layoutAction: SheetAction | null = customization.layoutShortcut
    ? { id: `${module}.layout`, label: `${label} layout`, description: 'Compare, preview and change how this module looks', icon: <LayoutTemplate size={18} />, onSelect: () => openSettingsTarget({ category: 'layout_explorer', module }) }
    : null;

  if ((customization.settingsExposure ?? 'shortcut') === 'hidden') {
    return { module, label, action: null, actions: [], dialog: null, inline: null, layoutAction };
  }
  const shortcut: SheetAction = { id: `${module}.settings`, label: `${label} settings`, description: 'Opens this module’s page in Settings', icon: <Settings size={18} />, onSelect: openCenter };
  const onDemand = resolution?.access === 'containers' ? resolution.onDemand : [];
  const actions: SheetAction[] = onDemand.length
    ? onDemand.map((container, index) => {
      const count = resolution?.byContainer[container]?.length ?? 0;
      return {
        id: index === 0 ? `${module}.settings` : `${module}.settings.${container}`,
        label: index === 0 ? `${label} settings` : `${label} settings (${settingsContainer(container).label.toLowerCase()})`,
        description: `${count} chosen setting${count === 1 ? '' : 's'} here, the rest in Settings`,
        icon: <SlidersHorizontal size={18} />,
        onSelect: () => host?.open(container),
      };
    })
    : [shortcut];
  return { module, label, action: actions[0] ?? null, actions, dialog: null, inline: null, layoutAction };
}

export const ModuleSettingsAccess: React.FC<{ module?: LayoutModuleId; className?: string }> = ({ module: moduleProp, className }) => {
  const context = useModulePresentationContext();
  const { activeView } = useApp();
  const module = moduleProp ?? context?.module ?? layoutModuleForView(activeView).id;
  const label = LAYOUT_MODULES.find(item => item.id === module)?.label ?? 'Module';
  const customization = context?.module === module ? context.customization : {};
  const hostAny = useModuleSettingsHost();
  const host = hostAny?.module === module ? hostAny : null;
  useEffect(() => runWhenIdle(() => preloadModuleSettingsPanel(module)), [module]);
  const exposure = customization.settingsExposure ?? 'shortcut';
  // The host shows the chosen containers (and their Settings buttons) whenever the user chose any.
  const hostShows = host?.resolution.access === 'containers';
  const layoutButton = customization.layoutShortcut ? (
    <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={() => openSettingsTarget({ category: 'layout_explorer', module })}
      data-testid="module-layout-shortcut" aria-label={`${label} layout`}>
      <LayoutTemplate size={14} aria-hidden="true" /> <span className="dp-module-settings-label">Layout</span>
    </button>
  ) : null;
  const showShortcut = exposure !== 'hidden' && !hostShows;
  if (!layoutButton && !showShortcut) return null;
  return (
    <div className={`dp-module-settings-access${className ? ` ${className}` : ''}`}>
      {layoutButton}
      {showShortcut && (
        <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={() => openSettingsTarget({ category: 'module_settings', module })}
          data-testid="module-settings-shortcut" aria-label={`${label} settings`}>
          <Settings size={14} aria-hidden="true" /> <span className="dp-module-settings-label">Settings</span>
        </button>
      )}
    </div>
  );
};
