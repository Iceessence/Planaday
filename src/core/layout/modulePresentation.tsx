// Prompt 2.4 (UX-24-B3, UX-24-J3): the presentation of the module on screen.
//
// ModuleStage resolves the active view's layout module and provides this context, so everything rendered inside the
// module (including its sheets and dialogs) reads the module's own mode, while the shell keeps the application-wide
// mode. Code outside a module stage falls back to the shell.

import React, { createContext, useContext, useMemo } from 'react';
import { useApp } from '../AppContext';
import { capabilityForPresentation, type PresentationModeId } from '../presentationMode';
import type { AppSettings, NavView } from '../types';
import { layoutModuleForView, type LayoutModuleId } from './layoutModules';
import { DEFAULT_NEW_COMPONENT_POLICY, resolveCustomization, resolveModuleLayout, type LayoutSource, type ModuleCustomization, type NewComponentPolicy, type ResolvedLayout } from './layoutPrefs';

export interface ModulePresentation {
  view: NavView;
  module: LayoutModuleId;
  /** The module's resolved presentation. */
  mode: PresentationModeId;
  /** Where the module's presentation comes from (UX-24-K3). */
  source: LayoutSource;
  skipped: ResolvedLayout['skipped'];
  /** The application shell's presentation. */
  shellMode: PresentationModeId;
  customization: ModuleCustomization;
  /** Prompt 2.4.1A4: where parts added by an update go when this screen is customized. */
  newComponentPolicy: NewComponentPolicy;
}

const ModulePresentationContext = createContext<ModulePresentation | null>(null);

export function useResolvedModulePresentation(view: NavView): ModulePresentation {
  const { layoutInput, presentationMode } = useApp();
  const module = layoutModuleForView(view).id;
  return useMemo(() => {
    // A partial application context (some tests render modules alone) has no layout input: use the shell's mode.
    const resolved: ResolvedLayout = layoutInput
      ? resolveModuleLayout(layoutInput, module)
      : { mode: presentationMode ?? 'advanced', source: 'device-default', skipped: [] };
    if (!layoutInput) {
      return { view, module, mode: resolved.mode, source: resolved.source, skipped: [], shellMode: resolved.mode, customization: {}, newComponentPolicy: DEFAULT_NEW_COMPONENT_POLICY };
    }
    return {
      view, module, mode: resolved.mode, source: resolved.source, skipped: resolved.skipped, shellMode: presentationMode,
      customization: resolveCustomization(layoutInput, module, resolved.mode),
      newComponentPolicy: layoutInput.context.newComponentPolicy ?? DEFAULT_NEW_COMPONENT_POLICY,
    };
  }, [layoutInput, module, presentationMode, view]);
}

export const ModulePresentationProvider: React.FC<{ value: ModulePresentation; children: React.ReactNode }> = ({ value, children }) => (
  <ModulePresentationContext.Provider value={value}>{children}</ModulePresentationContext.Provider>
);

/** The module presentation in effect here, or null outside a module stage. */
export function useModulePresentationContext(): ModulePresentation | null {
  return useContext(ModulePresentationContext);
}

/** The presentation mode in effect here: the module's own inside a module stage, otherwise the shell's. */
export function usePresentationHere(): PresentationModeId {
  const shell = useApp().presentationMode;
  return useContext(ModulePresentationContext)?.mode ?? shell;
}

/**
 * Settings as the module sees them: the capability (Simple's reduced feature set or the full set) follows the
 * module's presentation, so a module set to Simple shows Simple's essentials inside an Advanced shell, and the reverse.
 * Permissions and entitlements are unchanged; only `interfaceMode` differs from the shell's settings.
 */
export function useModuleCapabilitySettings(): AppSettings {
  const { settings } = useApp();
  const mode = useContext(ModulePresentationContext)?.mode;
  return useMemo(() => {
    if (!mode) return settings;
    const capability = capabilityForPresentation(mode);
    return settings.interfaceMode === capability ? settings : { ...settings, interfaceMode: capability };
  }, [settings, mode]);
}
