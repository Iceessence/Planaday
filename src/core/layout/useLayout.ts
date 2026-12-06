// Prompt 2.4 (UX-24-J1–J9, UX-24-K1–K6, UX-24-F1, UX-24-F7): reading and changing layouts.
//
// Every change is planned first (planLayoutChange and friends), so the UI can show what changes and ask before a bulk
// change or a reset, then committed in one device-preference write. Business settings, records and integrations are
// never touched; the only workspace setting written is the capability the new application layout implies (as in 2.1).

import { useCallback, useMemo } from 'react';
import { useApp } from '../AppContext';
import { createId } from '../db';
import { capabilityForPresentation, type PresentationModeId } from '../presentationMode';
import type { LayoutModuleId } from './layoutModules';
import {
  BUILTIN_LAYOUT_PROFILES, createProfileFromCurrent, findLayoutProfile, moduleInherits, normalizeComputerState,
  normalizeCustomization, normalizeGameMenuState, normalizeLayoutProfile, planApplyProfile, planLayoutChange,
  planRestorePrevious, resolveCustomization, resolveModuleLayout, resolveShellLayout,
  type ComputerWorkspaceState, type GameMenuState, type LayoutChange, type LayoutChangePlan, type LayoutContextState,
  type LayoutDeviceClass, type LayoutPreview, type LayoutProfile, type ModuleCustomization, type ResolvedLayout,
} from './layoutPrefs';
import { exitLayoutPreview, getLayoutPreview, startLayoutPreview } from './layoutPreview';

export interface LayoutApi {
  shell: ResolvedLayout;
  savedShell: ResolvedLayout;
  preview: LayoutPreview | null;
  contextKey: string;
  context: LayoutContextState;
  profiles: LayoutProfile[];
  builtInProfiles: readonly LayoutProfile[];
  activeProfile: LayoutProfile | null;
  resolveModule: (module: LayoutModuleId) => ResolvedLayout;
  resolveSavedModule: (module: LayoutModuleId) => ResolvedLayout;
  inherits: (module: LayoutModuleId) => boolean;
  customizationFor: (module: LayoutModuleId, mode: PresentationModeId) => ModuleCustomization;
  plan: (change: LayoutChange) => LayoutChangePlan;
  planProfile: (profileId: string) => LayoutChangePlan | null;
  planRestore: () => ReturnType<typeof planRestorePrevious>;
  commit: (plan: LayoutChangePlan & { deviceDefaultCleared?: boolean; clearDeviceDefault?: boolean }) => Promise<void>;
  saveCustomization: (module: LayoutModuleId, mode: PresentationModeId, customization: ModuleCustomization | null) => Promise<void>;
  patchComputer: (patch: Partial<ComputerWorkspaceState>) => Promise<void>;
  patchGameMenu: (patch: Partial<GameMenuState>) => Promise<void>;
  createProfile: (name: string, deviceClass?: LayoutDeviceClass) => Promise<LayoutProfile>;
  /** Saves what a planned change would produce as a new profile, without applying it (UX-24-L13). */
  saveProfileFromPlan: (plan: LayoutChangePlan, name: string) => Promise<LayoutProfile>;
  renameProfile: (id: string, name: string) => Promise<void>;
  duplicateProfile: (id: string) => Promise<LayoutProfile>;
  deleteProfile: (id: string) => Promise<void>;
  saveCurrentIntoProfile: (id: string) => Promise<void>;
  addImportedProfile: (profile: LayoutProfile) => Promise<void>;
  startPreview: (preview: Omit<LayoutPreview, 'startedAt'>) => void;
  exitPreview: () => void;
}

export function useLayout(): LayoutApi {
  const {
    layoutInput, savedLayoutInput, layoutContextKey, deviceLayout, layoutProfiles, patchDevicePrefs, patchSettings, settings,
  } = useApp();

  const writeContext = useCallback(async (context: LayoutContextState, extra: { presentationMode?: PresentationModeId | undefined; clearDefault?: boolean } = {}) => {
    const nextContext = layoutContextKey === 'default' ? context : {
      ...context,
      ...(extra.presentationMode ? { defaultMode: extra.presentationMode } : {}),
      ...(extra.clearDefault ? { defaultMode: undefined } : {}),
    };
    const layout = { ...deviceLayout, contexts: { ...deviceLayout.contexts, [layoutContextKey]: nextContext } };
    const patch: Parameters<typeof patchDevicePrefs>[0] = { layout };
    if (layoutContextKey === 'default') {
      if (extra.presentationMode) patch.presentationMode = extra.presentationMode;
      else if (extra.clearDefault) patch.presentationMode = undefined;
    }
    await patchDevicePrefs(patch);
  }, [deviceLayout, layoutContextKey, patchDevicePrefs]);

  const syncCapability = useCallback(async (input: typeof savedLayoutInput) => {
    const capability = capabilityForPresentation(resolveShellLayout(input).mode);
    if (settings.interfaceMode !== capability) await patchSettings({ interfaceMode: capability });
  }, [patchSettings, settings.interfaceMode]);

  const commit = useCallback<LayoutApi['commit']>(async (plan) => {
    const clear = Boolean(plan.deviceDefaultCleared || plan.clearDeviceDefault);
    await writeContext(plan.context, { presentationMode: plan.deviceDefault, clearDefault: clear && !plan.deviceDefault });
    const profile = findLayoutProfile(layoutProfiles, plan.context.activeLayoutProfileId);
    await syncCapability({
      ...savedLayoutInput, context: plan.context, profile,
      deviceDefault: plan.deviceDefault ?? (clear ? undefined : savedLayoutInput.deviceDefault),
    });
  }, [layoutProfiles, savedLayoutInput, syncCapability, writeContext]);

  const writeProfiles = useCallback(async (profiles: LayoutProfile[]) => {
    await patchSettings({ layoutProfiles: profiles.filter(profile => !profile.builtIn) });
  }, [patchSettings]);

  return useMemo<LayoutApi>(() => {
    const activeProfile = savedLayoutInput.profile;
    return {
      shell: resolveShellLayout(layoutInput),
      savedShell: resolveShellLayout(savedLayoutInput),
      preview: getLayoutPreview(),
      contextKey: layoutContextKey,
      context: savedLayoutInput.context,
      profiles: layoutProfiles,
      builtInProfiles: BUILTIN_LAYOUT_PROFILES,
      activeProfile,
      resolveModule: module => resolveModuleLayout(layoutInput, module),
      resolveSavedModule: module => resolveModuleLayout(savedLayoutInput, module),
      inherits: module => moduleInherits(savedLayoutInput, module),
      customizationFor: (module, mode) => resolveCustomization(layoutInput, module, mode),
      plan: change => planLayoutChange(savedLayoutInput, change),
      planProfile: profileId => {
        const profile = findLayoutProfile(layoutProfiles, profileId);
        return profile ? planApplyProfile(savedLayoutInput, profile) : null;
      },
      planRestore: () => planRestorePrevious(savedLayoutInput),
      commit,
      saveCustomization: async (module, mode, customization) => {
        const key = `${module}::${mode}`;
        const customizations = { ...savedLayoutInput.context.customizations };
        const normalized = customization ? normalizeCustomization(customization) : null;
        if (normalized && Object.keys(normalized).length) customizations[key] = normalized;
        else delete customizations[key];
        await writeContext({ ...savedLayoutInput.context, customizations });
      },
      patchComputer: async patch => {
        const computer = normalizeComputerState({ ...savedLayoutInput.context.computer, ...patch });
        await writeContext({ ...savedLayoutInput.context, computer });
      },
      patchGameMenu: async patch => {
        const gameMenu = normalizeGameMenuState({ ...savedLayoutInput.context.gameMenu, ...patch });
        await writeContext({ ...savedLayoutInput.context, gameMenu });
      },
      createProfile: async (name, deviceClass = 'any') => {
        const profile = createProfileFromCurrent(savedLayoutInput, name, createId('lp'), deviceClass);
        await writeProfiles([...layoutProfiles, profile]);
        return profile;
      },
      saveProfileFromPlan: async (plan, name) => {
        const input = {
          ...savedLayoutInput, context: plan.context,
          profile: findLayoutProfile(layoutProfiles, plan.context.activeLayoutProfileId),
          deviceDefault: plan.deviceDefault ?? (plan.clearDeviceDefault ? undefined : savedLayoutInput.deviceDefault),
        };
        const profile = createProfileFromCurrent(input, name, createId('lp'));
        await writeProfiles([...layoutProfiles, profile]);
        return profile;
      },
      renameProfile: async (id, name) => {
        const renamed = layoutProfiles.map(profile => {
          if (profile.id !== id) return profile;
          return normalizeLayoutProfile({ ...profile, name, updatedAt: new Date().toISOString() }) ?? profile;
        });
        await writeProfiles(renamed);
      },
      duplicateProfile: async id => {
        const source = findLayoutProfile(layoutProfiles, id);
        if (!source) throw new Error('That layout profile no longer exists.');
        const now = new Date().toISOString();
        const copy = normalizeLayoutProfile({ ...source, id: createId('lp'), name: `${source.name} (copy)`.slice(0, 60), createdAt: now, updatedAt: now });
        if (!copy) throw new Error('That layout profile could not be copied.');
        await writeProfiles([...layoutProfiles, copy]);
        return copy;
      },
      deleteProfile: async id => {
        await writeProfiles(layoutProfiles.filter(profile => profile.id !== id));
        if (savedLayoutInput.context.activeLayoutProfileId === id) {
          // The profile's choices stop applying; this device's own choices and every record are unchanged.
          await writeContext({ ...savedLayoutInput.context, activeLayoutProfileId: null });
        }
      },
      saveCurrentIntoProfile: async id => {
        const existing = layoutProfiles.find(profile => profile.id === id);
        if (!existing) throw new Error('Built-in profiles cannot be changed; duplicate one first.');
        const updated = createProfileFromCurrent(savedLayoutInput, existing.name, existing.id, existing.deviceClass);
        await writeProfiles(layoutProfiles.map(profile => profile.id === id ? { ...updated, createdAt: existing.createdAt } : profile));
      },
      addImportedProfile: async profile => { await writeProfiles([...layoutProfiles, profile]); },
      startPreview: preview => startLayoutPreview(preview),
      exitPreview: () => exitLayoutPreview(),
    };
  }, [commit, layoutContextKey, layoutInput, layoutProfiles, savedLayoutInput, writeContext, writeProfiles]);
}
