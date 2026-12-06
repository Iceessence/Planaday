// Prompt 2.4.1 (Checkpoint C): where a module's exposed settings appear inside the module.
//
// A user who chooses to show settings inside a module picks a container for them, for the whole module
// (ModuleCustomization.settingsExposure) and, if they like, a different container for any single setting
// (ModuleCustomization.settingPlacement). Every container listed here is rendered by ModuleSettingsHost
// (src/components/Common/ModuleSettingsHost.tsx) with its own structure and behavior; none of them is an alias of another.
//
// Two things can stop a container from being used where it was chosen, and in both cases the stored choice is kept
// unchanged and the setting is shown in a stated fallback instead, so the choice returns when the condition passes:
//   - side columns (sidebar, panel) need a wide module area and are not part of the Phone presentation;
//   - a container holds only the controls that fit it (a menu holds switches and choices; header and toolbar rows hold
//     no large editors).
// Everything here is pure and data-only so the Settings Center, the Layout Explorer and the module host agree.

import type { SettingControl } from '../registry/settingsRegistry';

export type SettingsContainer =
  | 'inline' | 'header' | 'toolbar' | 'menu' | 'dropdown' | 'sheet' | 'tab' | 'sidebar' | 'panel' | 'page';

export type SettingControlKind = SettingControl['kind'];

export interface SettingsContainerDefinition {
  id: SettingsContainer;
  label: string;
  /** What the user actually gets: the rendered behavior, not an intention. */
  description: string;
  /** Opened from a Settings control rather than always on screen. */
  onDemand: boolean;
  /** A column beside the module content: needs a wide module area and is not part of the Phone presentation. */
  side: boolean;
  /** Control kinds this container can hold. Others are shown in the sheet instead (with a note). */
  fits: readonly SettingControlKind[];
}

const ALL_KINDS: readonly SettingControlKind[] = ['toggle', 'select', 'number', 'text', 'time', 'panel'];
const ROW_KINDS: readonly SettingControlKind[] = ['toggle', 'select', 'number', 'text', 'time'];
const MENU_KINDS: readonly SettingControlKind[] = ['toggle', 'select'];

export const SETTINGS_CONTAINERS: readonly SettingsContainerDefinition[] = [
  { id: 'inline', label: 'Inline', description: 'A card of settings above the module’s content.', onDemand: false, side: false, fits: ALL_KINDS },
  { id: 'header', label: 'Header', description: 'A compact row of settings at the top of the module that scrolls with it.', onDemand: false, side: false, fits: ROW_KINDS },
  { id: 'toolbar', label: 'Toolbar', description: 'A settings toolbar kept at the bottom of the module; arrow keys move between its controls.', onDemand: false, side: false, fits: ROW_KINDS },
  { id: 'menu', label: 'Overflow menu', description: 'Switches and choices in a menu that opens from a Settings button.', onDemand: true, side: false, fits: MENU_KINDS },
  { id: 'dropdown', label: 'Dropdown', description: 'A small panel that drops down from a Settings button; the module stays usable around it.', onDemand: true, side: false, fits: ALL_KINDS },
  { id: 'sheet', label: 'Sheet', description: 'A sheet (dialog) opened from a Settings button.', onDemand: true, side: false, fits: ALL_KINDS },
  { id: 'tab', label: 'Separate tab', description: 'A Settings tab beside the module’s content; switching tabs keeps your place, drafts and playback.', onDemand: true, side: false, fits: ALL_KINDS },
  { id: 'sidebar', label: 'Sidebar', description: 'A column of settings at the start side of the module, always shown on wide screens.', onDemand: false, side: true, fits: ALL_KINDS },
  { id: 'panel', label: 'Side panel', description: 'A collapsible information panel at the end side of the module on wide screens.', onDemand: false, side: true, fits: ALL_KINDS },
  { id: 'page', label: 'Secondary page', description: 'A separate page opened from a Settings button; Back returns to the module where you left it.', onDemand: true, side: false, fits: ALL_KINDS },
] as const;

export const SETTINGS_CONTAINER_IDS: ReadonlySet<SettingsContainer> = new Set(SETTINGS_CONTAINERS.map(container => container.id));

/** Where a side column goes when it cannot be shown, chosen to keep its intent: a persistent region, or one on demand. */
const SIDE_FALLBACK: Record<'sidebar' | 'panel', SettingsContainer> = { sidebar: 'tab', panel: 'sheet' };

/** The narrowest module area (CSS px) that keeps a 260 px settings column beside readable content. */
export const SIDE_COLUMN_MIN_WIDTH = 760;

export function settingsContainer(id: SettingsContainer): SettingsContainerDefinition {
  return SETTINGS_CONTAINERS.find(container => container.id === id) ?? SETTINGS_CONTAINERS[0];
}

export function isSettingsContainer(value: unknown): value is SettingsContainer {
  return typeof value === 'string' && SETTINGS_CONTAINER_IDS.has(value as SettingsContainer);
}

/** Whether a presentation mode can show a side column at all (Phone is single-column by design). */
export function modeAllowsSideColumns(mode: string): boolean {
  return mode !== 'phone';
}

/** The containers a setting with this control can be placed in. */
export function containersForControl(kind: SettingControlKind): SettingsContainer[] {
  return SETTINGS_CONTAINERS.filter(container => container.fits.includes(kind)).map(container => container.id);
}

export type PlacementFallbackReason = 'mode' | 'narrow' | 'control';

export const PLACEMENT_FALLBACK_TEXT: Record<PlacementFallbackReason, string> = {
  mode: 'This layout has no side columns, so it is shown in its fallback. Your choice is kept for layouts that have them.',
  narrow: 'The module area is too narrow for a side column right now, so it is shown in its fallback until there is room.',
  control: 'This container cannot hold this kind of setting, so it is shown in the sheet.',
};

export interface PlacedSetting {
  id: string;
  /** Where it is shown now. */
  container: SettingsContainer;
  /** Where the user put it (kept unchanged in storage). */
  requested: SettingsContainer;
  fallback?: PlacementFallbackReason;
}

export interface SettingsPlacementResolution {
  /** 'hidden' (no local access), 'shortcut' (one button to the Settings Center) or 'containers'. */
  access: 'hidden' | 'shortcut' | 'containers';
  placed: PlacedSetting[];
  /** Setting IDs per container, in the user's order. */
  byContainer: Partial<Record<SettingsContainer, string[]>>;
  /** On-demand containers that have settings, in a stable order (the first is the primary). */
  onDemand: SettingsContainer[];
}

export interface PlacementInput {
  settingsExposure?: string;
  exposedSettings?: readonly string[];
  settingPlacement?: Readonly<Record<string, string>>;
}

export interface PlacementContext {
  mode: string;
  /** Whether the module area is wide enough for a side column. */
  wide: boolean;
  /** The control kind of a setting this module may expose, or undefined if it may not. */
  controlOf: (settingId: string) => SettingControlKind | undefined;
}

/** Where one container is shown given the mode and width, before control fit. */
export function effectiveContainer(requested: SettingsContainer, mode: string, wide: boolean): { container: SettingsContainer; fallback?: PlacementFallbackReason } {
  if (requested === 'sidebar' || requested === 'panel') {
    if (!modeAllowsSideColumns(mode)) return { container: SIDE_FALLBACK[requested], fallback: 'mode' };
    if (!wide) return { container: SIDE_FALLBACK[requested], fallback: 'narrow' };
  }
  return { container: requested };
}

/** Resolve every exposed setting to the container it is shown in now. Pure; never changes the stored choice. */
export function resolveSettingsPlacement(input: PlacementInput, context: PlacementContext): SettingsPlacementResolution {
  const exposure = input.settingsExposure ?? 'shortcut';
  if (exposure === 'hidden') return { access: 'hidden', placed: [], byContainer: {}, onDemand: [] };
  if (!isSettingsContainer(exposure)) return { access: 'shortcut', placed: [], byContainer: {}, onDemand: [] };
  const placed: PlacedSetting[] = [];
  const byContainer: Partial<Record<SettingsContainer, string[]>> = {};
  for (const id of input.exposedSettings ?? []) {
    const kind = context.controlOf(id);
    if (!kind || placed.some(item => item.id === id)) continue;
    const own = input.settingPlacement?.[id];
    const requested: SettingsContainer = isSettingsContainer(own) ? own : exposure;
    let { container, fallback } = effectiveContainer(requested, context.mode, context.wide);
    if (!settingsContainer(container).fits.includes(kind)) { container = 'sheet'; fallback = 'control'; }
    placed.push({ id, container, requested, ...(fallback ? { fallback } : {}) });
    (byContainer[container] ??= []).push(id);
  }
  if (!placed.length) return { access: 'shortcut', placed: [], byContainer: {}, onDemand: [] };
  const onDemand = SETTINGS_CONTAINERS.filter(container => container.onDemand && byContainer[container.id]?.length).map(container => container.id);
  return { access: 'containers', placed, byContainer, onDemand };
}
