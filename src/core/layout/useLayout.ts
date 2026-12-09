// Prompt 2.4 (UX-24-J1–J9, UX-24-K1–K6, UX-24-F1, UX-24-F7): reading and changing layouts.
//
// Every change is planned first (planLayoutChange and friends), so the UI can show what changes and ask before a bulk
// change or a reset, then committed in one device-preference write. Business settings, records and integrations are
// never touched; the only workspace setting written is the capability the new application layout implies (as in 2.1).
//
// Prompt 2.4.1A4 (Checkpoint N): a commit writes only what the change alters onto the layout as stored, keeps every
// value this version cannot read, verifies the result and stores a recovery snapshot in the same transaction
// (layoutDocument.ts, layoutHistory.ts). A layout saved by a newer version that this one may not change is shown but
// never saved; the change is refused with the reason. Profile changes keep unknown fields and stored entries this
// version cannot read, and are snapshotted before they are saved.

import { useCallback, useMemo } from 'react';
import { useApp } from '../AppContext';
import { createId, db, type DeviceLocalPrefs } from '../db';
import { capabilityForPresentation, type PresentationModeId } from '../presentationMode';
import type { AppSettings } from '../types';
import type { LayoutModuleId } from './layoutModules';
import {
  BUILTIN_LAYOUT_PROFILES, createProfileFromCurrent, DEFAULT_NEW_COMPONENT_POLICY, findLayoutProfile, moduleInherits,
  normalizeComputerState, normalizeCustomization, normalizeGameMenuState, normalizeLayoutProfile, planApplyProfile,
  planLayoutChange, planRestorePrevious, resolveCustomization, resolveModuleLayout, resolveShellLayout,
  type ComputerWorkspaceState, type DeviceLayoutPrefs, type GameMenuState, type LayoutChange, type LayoutChangePlan,
  type LayoutContextState, type LayoutDeviceClass, type LayoutPreview, type LayoutProfile, type ModuleCustomization,
  type NewComponentPolicy, type ResolvedLayout,
} from './layoutPrefs';
import {
  isRecord, layoutDocumentAccess, LayoutDocumentError, planLayoutWrite, planProfilesWrite, profileEntryEditable,
  type LayoutDocumentAccess,
} from './layoutDocument';
import { commitLayoutChange, planHistoryRestore, recordLayoutSnapshot, type LayoutChangeKind, type LayoutHistoryEntry } from './layoutHistory';
import { exitLayoutPreview, getLayoutPreview, startLayoutPreview } from './layoutPreview';
import { settleNewParts } from '../registry/moduleSurfaces';

export interface LayoutApi {
  shell: ResolvedLayout;
  savedShell: ResolvedLayout;
  preview: LayoutPreview | null;
  contextKey: string;
  context: LayoutContextState;
  profiles: LayoutProfile[];
  builtInProfiles: readonly LayoutProfile[];
  activeProfile: LayoutProfile | null;
  /** Prompt 2.4.1A4: whether this version may save layout changes on this device, and why not. */
  access: LayoutDocumentAccess;
  /** Prompt 2.4.1A4: where parts added by an update go on customized screens. */
  newComponentPolicy: NewComponentPolicy;
  resolveModule: (module: LayoutModuleId) => ResolvedLayout;
  resolveSavedModule: (module: LayoutModuleId) => ResolvedLayout;
  inherits: (module: LayoutModuleId) => boolean;
  customizationFor: (module: LayoutModuleId, mode: PresentationModeId) => ModuleCustomization;
  plan: (change: LayoutChange) => LayoutChangePlan;
  planProfile: (profileId: string) => LayoutChangePlan | null;
  planRestore: () => ReturnType<typeof planRestorePrevious>;
  /** Resolves false when the change was refused (the reason is shown). */
  commit: (plan: LayoutChangePlan & { deviceDefaultCleared?: boolean; clearDeviceDefault?: boolean }) => Promise<boolean>;
  saveCustomization: (module: LayoutModuleId, mode: PresentationModeId, customization: ModuleCustomization | null) => Promise<boolean>;
  patchComputer: (patch: Partial<ComputerWorkspaceState>) => Promise<boolean>;
  patchGameMenu: (patch: Partial<GameMenuState>) => Promise<boolean>;
  setNewComponentPolicy: (policy: NewComponentPolicy) => Promise<boolean>;
  createProfile: (name: string, deviceClass?: LayoutDeviceClass) => Promise<LayoutProfile>;
  /** Saves what a planned change would produce as a new profile, without applying it (UX-24-L13). */
  saveProfileFromPlan: (plan: LayoutChangePlan, name: string) => Promise<LayoutProfile>;
  renameProfile: (id: string, name: string) => Promise<void>;
  duplicateProfile: (id: string) => Promise<LayoutProfile>;
  deleteProfile: (id: string) => Promise<void>;
  saveCurrentIntoProfile: (id: string) => Promise<void>;
  addImportedProfile: (profile: LayoutProfile) => Promise<void>;
  /** Prompt 2.4.1A4 (17.1): brings back a snapshot from the layout history; the current layout is snapshotted first. */
  restoreFromHistory: (entry: LayoutHistoryEntry) => Promise<boolean>;
  startPreview: (preview: Omit<LayoutPreview, 'startedAt'>) => void;
  exitPreview: () => void;
}

const PROFILE_READ_ONLY = 'This profile was saved by a newer version of Planaday, so this version does not change it. Duplicate it to make a copy you can change.';

export function useLayout(): LayoutApi {
  const {
    layoutInput, savedLayoutInput, layoutContextKey, layoutProfiles, patchSettings, settings, devicePrefs, pushToast,
  } = useApp();
  const access = useMemo(() => layoutDocumentAccess(devicePrefs.layout), [devicePrefs.layout]);
  const newComponentPolicy = savedLayoutInput.context.newComponentPolicy ?? DEFAULT_NEW_COMPONENT_POLICY;

  const refused = useCallback((error: unknown): false => {
    if (error instanceof LayoutDocumentError) {
      pushToast(error.message, { tone: 'danger' });
      return false;
    }
    throw error;
  }, [pushToast]);

  /** Plans the change on the stored layout inside the commit transaction, so changes made meanwhile are kept. */
  const writeContext = useCallback(async (
    kind: LayoutChangeKind, summary: string, context: LayoutContextState,
    extra: { presentationMode?: PresentationModeId | undefined; clearDefault?: boolean } = {},
  ): Promise<boolean> => {
    const key = layoutContextKey;
    const base = savedLayoutInput.context;
    const nextContext = key === 'default' ? context : {
      ...context,
      ...(extra.presentationMode ? { defaultMode: extra.presentationMode } : {}),
      ...(extra.clearDefault ? { defaultMode: undefined } : {}),
    };
    try {
      await commitLayoutChange({
        kind, summary,
        plan: current => {
          const write = planLayoutWrite(current.layout, key, base, nextContext);
          const patch: Partial<Omit<DeviceLocalPrefs, 'id'>> = {};
          if (write.changed) patch.layout = write.document as unknown as DeviceLayoutPrefs;
          if (key === 'default') {
            if (extra.presentationMode) patch.presentationMode = extra.presentationMode;
            else if (extra.clearDefault) patch.presentationMode = undefined;
          }
          return Object.keys(patch).length ? { patch, migrations: write.migrations } : null;
        },
      });
      return true;
    } catch (error) {
      return refused(error);
    }
  }, [layoutContextKey, refused, savedLayoutInput.context]);

  const syncCapability = useCallback(async (input: typeof savedLayoutInput) => {
    const capability = capabilityForPresentation(resolveShellLayout(input).mode);
    if (settings.interfaceMode !== capability) await patchSettings({ interfaceMode: capability });
  }, [patchSettings, settings.interfaceMode]);

  const commit = useCallback<LayoutApi['commit']>(async (plan) => {
    const clear = Boolean(plan.deviceDefaultCleared || plan.clearDeviceDefault);
    const saved = await writeContext('layout', plan.summary, plan.context, { presentationMode: plan.deviceDefault, clearDefault: clear && !plan.deviceDefault });
    if (!saved) return false;
    const profile = findLayoutProfile(layoutProfiles, plan.context.activeLayoutProfileId);
    await syncCapability({
      ...savedLayoutInput, context: plan.context, profile,
      deviceDefault: plan.deviceDefault ?? (clear ? undefined : savedLayoutInput.deviceDefault),
    });
    return true;
  }, [layoutProfiles, savedLayoutInput, syncCapability, writeContext]);

  /** Profiles: the stored list now, the list the change was planned from, and the planned list (three-way). */
  const writeProfiles = useCallback(async (next: LayoutProfile[], summary: string) => {
    const latest = await db.settings.get('app-settings') as AppSettings | undefined;
    const raw: unknown = latest ? latest.layoutProfiles : settings.layoutProfiles;
    const write = planProfilesWrite(raw, layoutProfiles, next);
    if (!write.changed) return;
    await recordLayoutSnapshot('profiles', summary, raw === undefined ? null : raw);
    if (write.quarantined.length) {
      // Values a profile change replaced are kept with the device layout's quarantine (when this version may write it).
      await commitLayoutChange({
        kind: 'recovery', summary: 'Kept profile values this version could not read',
        plan: current => {
          if (!layoutDocumentAccess(current.layout).editable) return null;
          const document: Record<string, unknown> = isRecord(current.layout) ? current.layout : { version: 1, contexts: {} };
          const kept = Array.isArray(document.quarantine) ? document.quarantine : [];
          return { patch: { layout: { ...document, quarantine: [...kept, ...write.quarantined].slice(-20) } as unknown as DeviceLayoutPrefs } };
        },
      }).catch(() => undefined);
    }
    await patchSettings({ layoutProfiles: write.list as LayoutProfile[] });
  }, [layoutProfiles, patchSettings, settings.layoutProfiles]);

  const storedProfileEditable = useCallback((id: string) => {
    const entry = Array.isArray(settings.layoutProfiles) ? (settings.layoutProfiles as unknown[]).find(item => isRecord(item) && item.id === id) : undefined;
    return profileEntryEditable(entry);
  }, [settings.layoutProfiles]);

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
      access,
      newComponentPolicy,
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
        const previous = resolveCustomization(savedLayoutInput, module, mode);
        const normalized = customization ? normalizeCustomization(customization) : null;
        // Parts new to this screen keep where the policy put them, so saving never moves anything (Checkpoint O).
        const settled = normalized ? settleNewParts(module, normalized, newComponentPolicy, previous) : null;
        if (settled && Object.keys(settled).some(field => field !== 'known')) customizations[key] = settled;
        else delete customizations[key];
        return writeContext('customization', `Customized ${module} in ${mode}`, { ...savedLayoutInput.context, customizations });
      },
      patchComputer: async patch => {
        const computer = normalizeComputerState({ ...savedLayoutInput.context.computer, ...patch });
        return writeContext('workspace', 'Changed the Computer workspace', { ...savedLayoutInput.context, computer });
      },
      patchGameMenu: async patch => {
        const gameMenu = normalizeGameMenuState({ ...savedLayoutInput.context.gameMenu, ...patch });
        return writeContext('workspace', 'Changed the Game Menu', { ...savedLayoutInput.context, gameMenu });
      },
      setNewComponentPolicy: async policy => writeContext('layout', 'Changed where new screen parts go', {
        ...savedLayoutInput.context, newComponentPolicy: policy,
      }),
      createProfile: async (name, deviceClass = 'any') => {
        const profile = createProfileFromCurrent(savedLayoutInput, name, createId('lp'), deviceClass);
        await writeProfiles([...layoutProfiles, profile], `Saved the layout profile “${profile.name}”`);
        return profile;
      },
      saveProfileFromPlan: async (plan, name) => {
        const input = {
          ...savedLayoutInput, context: plan.context,
          profile: findLayoutProfile(layoutProfiles, plan.context.activeLayoutProfileId),
          deviceDefault: plan.deviceDefault ?? (plan.clearDeviceDefault ? undefined : savedLayoutInput.deviceDefault),
        };
        const profile = createProfileFromCurrent(input, name, createId('lp'));
        await writeProfiles([...layoutProfiles, profile], `Saved the layout profile “${profile.name}”`);
        return profile;
      },
      renameProfile: async (id, name) => {
        if (!storedProfileEditable(id)) { pushToast(PROFILE_READ_ONLY, { tone: 'danger' }); return; }
        const renamed = layoutProfiles.map(profile => {
          if (profile.id !== id) return profile;
          return normalizeLayoutProfile({ ...profile, name, updatedAt: new Date().toISOString() }) ?? profile;
        });
        await writeProfiles(renamed, `Renamed a layout profile to “${name}”`);
      },
      duplicateProfile: async id => {
        const source = findLayoutProfile(layoutProfiles, id);
        if (!source) throw new Error('That layout profile no longer exists.');
        const now = new Date().toISOString();
        const copy = normalizeLayoutProfile({ ...source, id: createId('lp'), name: `${source.name} (copy)`.slice(0, 60), createdAt: now, updatedAt: now });
        if (!copy) throw new Error('That layout profile could not be copied.');
        await writeProfiles([...layoutProfiles, copy], `Duplicated “${source.name}”`);
        return copy;
      },
      deleteProfile: async id => {
        const name = layoutProfiles.find(profile => profile.id === id)?.name ?? 'a profile';
        await writeProfiles(layoutProfiles.filter(profile => profile.id !== id), `Deleted the layout profile “${name}”`);
        if (savedLayoutInput.context.activeLayoutProfileId === id) {
          // The profile's choices stop applying; this device's own choices and every record are unchanged.
          await writeContext('layout', 'Stopped using a deleted profile', { ...savedLayoutInput.context, activeLayoutProfileId: null });
        }
      },
      saveCurrentIntoProfile: async id => {
        const existing = layoutProfiles.find(profile => profile.id === id);
        if (!existing) throw new Error('Built-in profiles cannot be changed; duplicate one first.');
        if (!storedProfileEditable(id)) { pushToast(PROFILE_READ_ONLY, { tone: 'danger' }); return; }
        const updated = createProfileFromCurrent(savedLayoutInput, existing.name, existing.id, existing.deviceClass);
        await writeProfiles(layoutProfiles.map(profile => profile.id === id ? { ...updated, createdAt: existing.createdAt } : profile), `Updated “${existing.name}” from the current layout`);
      },
      addImportedProfile: async profile => { await writeProfiles([...layoutProfiles, profile], `Imported the layout profile “${profile.name}”`); },
      restoreFromHistory: async entry => {
        const plan = planHistoryRestore(entry, layoutProfiles);
        try {
          await commitLayoutChange({
            kind: 'restore', summary: plan.summary,
            plan: current => {
              if (!layoutDocumentAccess(current.layout).editable) throw new LayoutDocumentError(access.readOnlyReason ?? 'This layout cannot be changed by this version.', 'read_only');
              return { patch: { layout: plan.layout as DeviceLayoutPrefs | undefined, presentationMode: plan.presentationMode as DeviceLocalPrefs['presentationMode'] } };
            },
          });
        } catch (error) {
          return refused(error);
        }
        if (plan.profilesToAdd.length) await writeProfiles([...layoutProfiles, ...plan.profilesToAdd], 'Brought back deleted layout profiles');
        pushToast(plan.summary);
        return true;
      },
      startPreview: preview => startLayoutPreview(preview),
      exitPreview: () => exitLayoutPreview(),
    };
  }, [access, commit, layoutContextKey, layoutInput, layoutProfiles, newComponentPolicy, pushToast, refused, savedLayoutInput, storedProfileEditable, writeContext, writeProfiles]);
}
