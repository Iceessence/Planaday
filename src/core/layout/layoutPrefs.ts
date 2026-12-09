// Prompt 2.4 (UX-24-J1–J9, UX-24-K1–K6, UX-24-N1): application-wide and per-module layout preferences.
//
// Storage (see docs/development-program/PRESENTATION_ARCHITECTURE.md §4):
//   DeviceLocalPrefs.presentationMode   the application-wide default saved on this device (existing field)
//   DeviceLocalPrefs.layout             per-context layout state on this device, never synced
//   AppSettings.layoutProfiles          saved layout profiles of this installation
//
// Everything here is pure and data-only: no functions, HTML, tokens or record content are ever stored, and every value
// read from storage or an import passes through the normalizers, so malformed state can never block startup.

import { isDeliveredPresentationMode, presentationModeDefinition, type PresentationModeId } from '../presentationMode';
import type { NavView } from '../types';
import { isSettingsContainer, SETTINGS_CONTAINERS, type SettingsContainer } from './settingsPlacement';
import {
  isLayoutModuleId, LAYOUT_MODULES, layoutModulesInCategory, type LayoutCategoryId, type LayoutModuleId,
} from './layoutModules';
import { canonicalId, type StableIdKind } from './stableIds';

export const LAYOUT_STATE_VERSION = 1 as const;
export const LAYOUT_PROFILE_FORMAT = 'planaday-layout-profile' as const;

export type PlacementId =
  | 'header' | 'primaryToolbar' | 'secondaryToolbar' | 'fab' | 'bottomNav' | 'contextMenu' | 'overflowMenu' | 'sidebar'
  | 'dashboard' | 'detailPanel' | 'inline' | 'quickActions' | 'secondaryPage';

export const PLACEMENTS: readonly { id: PlacementId; label: string }[] = [
  { id: 'header', label: 'Header' },
  { id: 'primaryToolbar', label: 'Primary toolbar' },
  { id: 'secondaryToolbar', label: 'Secondary toolbar' },
  { id: 'fab', label: 'Floating action button' },
  { id: 'bottomNav', label: 'Bottom navigation' },
  { id: 'contextMenu', label: 'Context menu' },
  { id: 'overflowMenu', label: 'Overflow menu' },
  { id: 'sidebar', label: 'Sidebar' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'detailPanel', label: 'Detail panel' },
  { id: 'inline', label: 'Inline section' },
  { id: 'quickActions', label: 'Quick action area' },
  { id: 'secondaryPage', label: 'Secondary page' },
] as const;

/**
 * How a module offers its settings locally (Prompt 2.4.1): no local access, one shortcut to its Settings Center page,
 * or the chosen settings in a container (see settingsPlacement.ts). Every value here is rendered as described.
 */
export type SettingsExposure = 'hidden' | 'shortcut' | SettingsContainer;

export const SETTINGS_EXPOSURES: readonly { id: SettingsExposure; label: string; description: string }[] = [
  { id: 'hidden', label: 'Hide all local settings', description: 'Settings stay in the Settings Center only.' },
  { id: 'shortcut', label: 'Settings shortcut only', description: 'One button that opens this module’s page in Settings.' },
  ...SETTINGS_CONTAINERS.map(container => ({ id: container.id, label: `Chosen settings: ${container.label.toLowerCase()}`, description: container.description })),
] as const;

/**
 * Every exposure is rendered as described (Prompt 2.4.1 replaced the 2.4 placeholders), so all are offered. Side
 * columns still fall back in Phone and on narrow screens, with the reason shown and the choice kept.
 */
export const OFFERED_SETTINGS_EXPOSURES: ReadonlySet<SettingsExposure> = new Set<SettingsExposure>(SETTINGS_EXPOSURES.map(exposure => exposure.id));

export type PresetId = 'clean' | 'recommended' | 'compact' | 'detailed' | 'power';

export const PRESETS: readonly { id: PresetId; label: string; description: string }[] = [
  { id: 'clean', label: 'Clean', description: 'Only the primary workflow; everything else one step away.' },
  { id: 'recommended', label: 'Recommended', description: 'The primary workflow plus the most useful extras.' },
  { id: 'compact', label: 'Compact', description: 'Recommended controls with tighter spacing and fewer panels.' },
  { id: 'detailed', label: 'Detailed', description: 'Status panels, statistics and filters shown by default.' },
  { id: 'power', label: 'Power User', description: 'Every optional control and panel visible.' },
] as const;

/** One module's presentation choices in one mode. Stored as differences from its preset. */
export interface ModuleCustomization {
  preset?: PresetId;
  show?: string[];
  hide?: string[];
  placement?: Record<string, PlacementId>;
  order?: Partial<Record<PlacementId, string[]>>;
  settingsExposure?: SettingsExposure;
  exposedSettings?: string[];
  /** Prompt 2.4.1: a container for a single exposed setting, overriding settingsExposure for that setting. */
  settingPlacement?: Record<string, SettingsContainer>;
  /** UX-24-J6: a Layout entry in this module's menu that opens its layouts in the Layout Explorer. Off by default. */
  layoutShortcut?: boolean;
  density?: 'comfortable' | 'compact';
  /**
   * Prompt 2.4.1A4 (Checkpoint O): the screen parts this customization has seen, recorded when it is saved. A part
   * added to the module later is new to it, and the context's new-component policy decides where it appears, so an
   * update never rearranges a screen someone customized. Absent in customizations saved before 5.1.12: they have seen
   * every part up to the 5.1.12 baseline (moduleSurfaces.ts).
   */
  known?: string[];
}

/**
 * Prompt 2.4.1A4 (Checkpoint O, 18.1): where a part added by an update goes on a screen someone customized.
 * - discover: in the screen's menu and in Layout settings, never in a primary position (the default);
 * - manual: hidden until the person shows it; listed in Layout settings as new;
 * - hidden: hidden until the person shows it, without a notice;
 * - recommended: in the place Planaday designed for it, only when it fits beside what the person placed; otherwise as
 *   in discover. Layout settings say what was added and offer to undo it.
 */
export type NewComponentPolicy = 'discover' | 'manual' | 'hidden' | 'recommended';

export const NEW_COMPONENT_POLICIES: readonly { id: NewComponentPolicy; label: string; description: string }[] = [
  { id: 'discover', label: 'Put new parts in the menu', description: 'A new part goes into the screen’s menu and is listed in Layout settings; nothing on the screen moves.' },
  { id: 'manual', label: 'Let me add new parts myself', description: 'A new part stays hidden and is listed as new in Layout settings, where you can show it.' },
  { id: 'hidden', label: 'Keep new parts hidden', description: 'A new part stays hidden until you show it in Layout settings.' },
  { id: 'recommended', label: 'Place new parts where Planaday recommends', description: 'A new part goes where it was designed to go, only if it fits beside what you placed; otherwise into the menu. You can undo each one.' },
] as const;

export const DEFAULT_NEW_COMPONENT_POLICY: NewComponentPolicy = 'discover';

export interface ComputerWorkspaceState {
  sidebarSide: 'left' | 'right';
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  pinned: LayoutModuleId[];
  openTabs: NavView[];
  inspectorOpen: boolean;
  inspectorWidth: number;
  inspectorWidget: string;
  panelSizes: Record<string, number>;
  density: 'comfortable' | 'compact';
  showStatusBar: boolean;
  showToolbar: boolean;
  landingView?: NavView;
}

export interface GameMenuState {
  orientation: 'grid' | 'list' | 'strip';
  density: 'comfortable' | 'compact';
  labels: 'icon-text' | 'text' | 'icon';
  tileSize: 'small' | 'medium' | 'large';
  accent: 'theme' | 'blue' | 'green' | 'amber' | 'rose' | 'violet';
  favorites: LayoutModuleId[];
  quickActions: string[];
  transitions: boolean;
  showDescriptions: boolean;
  showSummaries: boolean;
  controller: boolean;
}

export interface LayoutRestorePoint {
  savedAt: string;
  label: string;
  defaultMode: string | null;
  moduleOverrides: Record<string, string>;
  activeLayoutProfileId: string | null;
}

export interface LayoutContextState {
  /** The application-wide default of a non-default context. The default context uses DeviceLocalPrefs.presentationMode. */
  defaultMode?: string;
  /** Module overrides on this device. Values are kept as strings so an unknown or planned mode survives untouched. */
  moduleOverrides: Record<string, string>;
  activeLayoutProfileId: string | null;
  /** Keyed `${module}::${mode}`; kept for every pair, active or not. */
  customizations: Record<string, ModuleCustomization>;
  computer: ComputerWorkspaceState;
  gameMenu: GameMenuState;
  restorePoint?: LayoutRestorePoint;
  /** Prompt 2.4.1A4: where parts added by an update go on customized screens (absent: discover). */
  newComponentPolicy?: NewComponentPolicy;
}

export interface DeviceLayoutPrefs {
  version: typeof LAYOUT_STATE_VERSION;
  contexts: Record<string, LayoutContextState>;
}

export type LayoutDeviceClass = 'any' | 'phone' | 'tablet' | 'desktop';

export interface LayoutProfile {
  id: string;
  name: string;
  version: typeof LAYOUT_STATE_VERSION;
  description?: string;
  defaultMode?: string;
  moduleOverrides: Record<string, string>;
  customizations: Record<string, ModuleCustomization>;
  deviceClass: LayoutDeviceClass;
  builtIn?: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Defaults

export const DEFAULT_COMPUTER_STATE: ComputerWorkspaceState = {
  sidebarSide: 'left', sidebarWidth: 248, sidebarCollapsed: false,
  pinned: ['today', 'calendar', 'tasks', 'notes', 'music'],
  openTabs: [], inspectorOpen: false, inspectorWidth: 340, inspectorWidget: 'agenda',
  panelSizes: {}, density: 'comfortable', showStatusBar: true, showToolbar: true,
};

export const DEFAULT_GAME_MENU_STATE: GameMenuState = {
  orientation: 'grid', density: 'comfortable', labels: 'icon-text', tileSize: 'medium', accent: 'theme',
  favorites: ['today', 'tasks', 'music', 'time_suite'], quickActions: ['tasks.create', 'chores.create', 'music.playPause', 'notes.create'],
  transitions: true, showDescriptions: true, showSummaries: true, controller: true,
};

export function emptyLayoutContext(): LayoutContextState {
  return {
    moduleOverrides: {}, activeLayoutProfileId: null, customizations: {},
    computer: { ...DEFAULT_COMPUTER_STATE, pinned: [...DEFAULT_COMPUTER_STATE.pinned], openTabs: [], panelSizes: {} },
    gameMenu: { ...DEFAULT_GAME_MENU_STATE, favorites: [...DEFAULT_GAME_MENU_STATE.favorites], quickActions: [...DEFAULT_GAME_MENU_STATE.quickActions] },
  };
}

export function emptyDeviceLayout(): DeviceLayoutPrefs {
  return { version: LAYOUT_STATE_VERSION, contexts: {} };
}

// ---------------------------------------------------------------------------------------------------------------
// Normalizers (UX-24-N1): every value from storage or an import passes through these.

const ID_PATTERN = /^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const MODE_PATTERN = /^[a-z][a-z_]{0,31}$/;
const MAX_LIST = 200;

const PLACEMENT_IDS = new Set<string>(PLACEMENTS.map(placement => placement.id));
const EXPOSURE_IDS = new Set<string>(SETTINGS_EXPOSURES.map(exposure => exposure.id));
const PRESET_IDS = new Set<string>(PRESETS.map(preset => preset.id));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function idList(value: unknown, max = MAX_LIST): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && ID_PATTERN.test(item) && !out.includes(item)) out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

/** Prompt 2.4.1A4: stored IDs are read as their current IDs (stableIds.ts); the stored values stay as written. */
function canonList<T extends string>(kind: StableIdKind, list: readonly T[]): T[] {
  return [...new Set(list.map(id => canonicalId(kind, id) as T))];
}

/** Entries under their current keys; an entry stored under the current key wins over one under an old key. */
function canonKeys<V>(kind: StableIdKind, entries: Array<[string, V]>): Array<[string, V]> {
  const direct = new Map<string, V>();
  const aliased = new Map<string, V>();
  for (const [key, value] of entries) {
    const id = canonicalId(kind, key);
    if (id === key) direct.set(id, value);
    else if (!aliased.has(id)) aliased.set(id, value);
  }
  for (const [id, value] of aliased) if (!direct.has(id)) direct.set(id, value);
  return [...direct];
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** A stored mode ID: any well-formed ID is kept (forward compatibility); resolution decides whether it applies. */
export function normalizeModeId(value: unknown): string | undefined {
  return typeof value === 'string' && MODE_PATTERN.test(value) ? value : undefined;
}

function normalizeOverrides(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isRecord(value)) return out;
  for (const [key, mode] of canonKeys('module', Object.entries(value))) {
    const normalized = normalizeModeId(mode);
    if (ID_PATTERN.test(key) && normalized && Object.keys(out).length < MAX_LIST) out[key] = normalized;
  }
  return out;
}

export function normalizeCustomization(value: unknown): ModuleCustomization | null {
  if (!isRecord(value)) return null;
  const out: ModuleCustomization = {};
  if (typeof value.preset === 'string' && PRESET_IDS.has(value.preset)) out.preset = value.preset as PresetId;
  const show = canonList('surface', idList(value.show)); if (show.length) out.show = show;
  const hide = canonList('surface', idList(value.hide)).filter(id => !show.includes(id)); if (hide.length) out.hide = hide;
  if (isRecord(value.placement)) {
    const placement: Record<string, PlacementId> = {};
    for (const [id, where] of canonKeys('surface', Object.entries(value.placement))) {
      if (ID_PATTERN.test(id) && typeof where === 'string' && PLACEMENT_IDS.has(where)) placement[id] = where as PlacementId;
    }
    if (Object.keys(placement).length) out.placement = placement;
  }
  if (isRecord(value.order)) {
    const order: Partial<Record<PlacementId, string[]>> = {};
    for (const [where, ids] of Object.entries(value.order)) {
      if (PLACEMENT_IDS.has(where)) { const list = canonList('surface', idList(ids)); if (list.length) order[where as PlacementId] = list; }
    }
    if (Object.keys(order).length) out.order = order;
  }
  if (typeof value.settingsExposure === 'string' && EXPOSURE_IDS.has(value.settingsExposure)) {
    out.settingsExposure = value.settingsExposure as SettingsExposure;
  }
  const exposed = canonList('setting', idList(value.exposedSettings, 40)); if (exposed.length) out.exposedSettings = exposed;
  if (isRecord(value.settingPlacement)) {
    const own: Record<string, SettingsContainer> = {};
    for (const [id, where] of canonKeys('setting', Object.entries(value.settingPlacement))) {
      if (ID_PATTERN.test(id) && isSettingsContainer(where) && Object.keys(own).length < 40) own[id] = where;
    }
    if (Object.keys(own).length) out.settingPlacement = own;
  }
  if (value.layoutShortcut === true) out.layoutShortcut = true;
  if (value.density === 'comfortable' || value.density === 'compact') out.density = value.density;
  if (Array.isArray(value.known)) out.known = canonList('surface', idList(value.known, 400));
  return out;
}

function normalizeCustomizations(value: unknown): Record<string, ModuleCustomization> {
  const out: Record<string, ModuleCustomization> = {};
  if (!isRecord(value)) return out;
  const entries = Object.entries(value).map(([key, item]): [string, unknown, boolean] => {
    const [module, ...rest] = key.split('::');
    const current = [module ? canonicalId('module', module) : module, ...rest].join('::');
    return [current, item, current !== key];
  });
  // An entry stored under the current module ID wins over one stored under an old ID (the sort is stable).
  for (const [key, item] of entries.sort(([, , a], [, , b]) => Number(a) - Number(b))) {
    if (key in out) continue;
    const [module, mode, extra] = key.split('::');
    if (extra !== undefined || !module || !ID_PATTERN.test(module) || !normalizeModeId(mode)) continue;
    const normalized = normalizeCustomization(item);
    if (normalized && Object.keys(out).length < 600) out[key] = normalized;
  }
  return out;
}

function viewList(value: unknown, max: number): NavView[] {
  return idList(value, max).filter(view => /^[a-z_]+$/.test(view)) as NavView[];
}

export function normalizeComputerState(value: unknown): ComputerWorkspaceState {
  const raw = isRecord(value) ? value : {};
  const sizes: Record<string, number> = {};
  if (isRecord(raw.panelSizes)) {
    for (const [key, size] of Object.entries(raw.panelSizes)) {
      if (ID_PATTERN.test(key) && typeof size === 'number' && Number.isFinite(size) && Object.keys(sizes).length < 120) {
        sizes[key] = Math.min(4000, Math.max(0, Math.round(size)));
      }
    }
  }
  return {
    sidebarSide: pick(raw.sidebarSide, ['left', 'right'] as const, DEFAULT_COMPUTER_STATE.sidebarSide),
    sidebarWidth: clamp(raw.sidebarWidth, 200, 420, DEFAULT_COMPUTER_STATE.sidebarWidth),
    sidebarCollapsed: raw.sidebarCollapsed === true,
    // Prompt 2.4.1A4: modules this version does not have are skipped before the limit, so they never hide known ones.
    pinned: Array.isArray(raw.pinned) ? canonList('module', idList(raw.pinned)).filter(isLayoutModuleId).slice(0, 24) : [...DEFAULT_COMPUTER_STATE.pinned],
    openTabs: canonList('view', viewList(raw.openTabs, 12)),
    inspectorOpen: raw.inspectorOpen === true,
    inspectorWidth: clamp(raw.inspectorWidth, 260, 640, DEFAULT_COMPUTER_STATE.inspectorWidth),
    inspectorWidget: typeof raw.inspectorWidget === 'string' && ID_PATTERN.test(raw.inspectorWidget) ? canonicalId('widget', raw.inspectorWidget) : DEFAULT_COMPUTER_STATE.inspectorWidget,
    panelSizes: sizes,
    density: pick(raw.density, ['comfortable', 'compact'] as const, DEFAULT_COMPUTER_STATE.density),
    showStatusBar: raw.showStatusBar !== false,
    showToolbar: raw.showToolbar !== false,
    ...(typeof raw.landingView === 'string' && /^[a-z_]+$/.test(raw.landingView) ? { landingView: canonicalId('view', raw.landingView) as NavView } : {}),
  };
}

export function normalizeGameMenuState(value: unknown): GameMenuState {
  const raw = isRecord(value) ? value : {};
  return {
    orientation: pick(raw.orientation, ['grid', 'list', 'strip'] as const, DEFAULT_GAME_MENU_STATE.orientation),
    density: pick(raw.density, ['comfortable', 'compact'] as const, DEFAULT_GAME_MENU_STATE.density),
    labels: pick(raw.labels, ['icon-text', 'text', 'icon'] as const, DEFAULT_GAME_MENU_STATE.labels),
    tileSize: pick(raw.tileSize, ['small', 'medium', 'large'] as const, DEFAULT_GAME_MENU_STATE.tileSize),
    accent: pick(raw.accent, ['theme', 'blue', 'green', 'amber', 'rose', 'violet'] as const, DEFAULT_GAME_MENU_STATE.accent),
    favorites: Array.isArray(raw.favorites) ? canonList('module', idList(raw.favorites)).filter(isLayoutModuleId).slice(0, 24) : [...DEFAULT_GAME_MENU_STATE.favorites],
    quickActions: Array.isArray(raw.quickActions) ? canonList('action', idList(raw.quickActions, 12)) : [...DEFAULT_GAME_MENU_STATE.quickActions],
    transitions: raw.transitions !== false,
    showDescriptions: raw.showDescriptions !== false,
    showSummaries: raw.showSummaries !== false,
    controller: raw.controller !== false,
  };
}

function normalizeRestorePoint(value: unknown): LayoutRestorePoint | undefined {
  if (!isRecord(value) || typeof value.savedAt !== 'string') return undefined;
  return {
    savedAt: value.savedAt.slice(0, 40),
    label: typeof value.label === 'string' ? value.label.slice(0, 120) : 'Previous layout',
    defaultMode: normalizeModeId(value.defaultMode) ?? null,
    moduleOverrides: normalizeOverrides(value.moduleOverrides),
    activeLayoutProfileId: typeof value.activeLayoutProfileId === 'string' && ID_PATTERN.test(value.activeLayoutProfileId) ? value.activeLayoutProfileId : null,
  };
}

export function normalizeLayoutContext(value: unknown): LayoutContextState {
  const raw = isRecord(value) ? value : {};
  const defaultMode = normalizeModeId(raw.defaultMode);
  const restorePoint = normalizeRestorePoint(raw.restorePoint);
  return {
    ...(defaultMode ? { defaultMode } : {}),
    moduleOverrides: normalizeOverrides(raw.moduleOverrides),
    activeLayoutProfileId: typeof raw.activeLayoutProfileId === 'string' && ID_PATTERN.test(raw.activeLayoutProfileId) ? raw.activeLayoutProfileId : null,
    customizations: normalizeCustomizations(raw.customizations),
    computer: normalizeComputerState(raw.computer),
    gameMenu: normalizeGameMenuState(raw.gameMenu),
    ...(restorePoint ? { restorePoint } : {}),
    ...(isNewComponentPolicy(raw.newComponentPolicy) ? { newComponentPolicy: raw.newComponentPolicy } : {}),
  };
}

export function isNewComponentPolicy(value: unknown): value is NewComponentPolicy {
  return typeof value === 'string' && NEW_COMPONENT_POLICIES.some(policy => policy.id === value);
}

/** Reads stored device layout state. Anything unreadable becomes an empty, valid state; startup never fails on it. */
export function normalizeDeviceLayout(value: unknown): DeviceLayoutPrefs {
  if (!isRecord(value) || !isRecord(value.contexts)) return emptyDeviceLayout();
  const contexts: Record<string, LayoutContextState> = {};
  for (const [key, context] of Object.entries(value.contexts)) {
    if (/^(default|profile:[A-Za-z0-9_.:-]{1,80})$/.test(key) && Object.keys(contexts).length < 32) contexts[key] = normalizeLayoutContext(context);
  }
  return { version: LAYOUT_STATE_VERSION, contexts };
}

export function normalizeLayoutProfile(value: unknown): LayoutProfile | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !ID_PATTERN.test(value.id)) return null;
  const name = typeof value.name === 'string' ? value.name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '';
  if (!name) return null;
  const now = new Date().toISOString();
  const defaultMode = normalizeModeId(value.defaultMode);
  return {
    id: value.id,
    name,
    version: LAYOUT_STATE_VERSION,
    ...(typeof value.description === 'string' && value.description.trim() ? { description: value.description.trim().slice(0, 240) } : {}),
    ...(defaultMode ? { defaultMode } : {}),
    moduleOverrides: normalizeOverrides(value.moduleOverrides),
    customizations: normalizeCustomizations(value.customizations),
    deviceClass: pick(value.deviceClass, ['any', 'phone', 'tablet', 'desktop'] as const, 'any'),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt.slice(0, 40) : now,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt.slice(0, 40) : now,
  };
}

export function normalizeLayoutProfiles(value: unknown): LayoutProfile[] {
  if (!Array.isArray(value)) return [];
  const out: LayoutProfile[] = [];
  for (const item of value) {
    const profile = normalizeLayoutProfile(item);
    if (profile && !profile.id.startsWith('builtin:') && !out.some(existing => existing.id === profile.id) && out.length < 50) out.push(profile);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Contexts (UX-24-D5, UX-24-K2): one person's layout never changes another's.

export function layoutContextKey(settings: { familyProfiles?: readonly { id: string }[]; activeProfileId?: string | null } | null | undefined): string {
  const active = settings?.activeProfileId;
  if ((settings?.familyProfiles?.length ?? 0) > 1 && active && active !== 'all' && ID_PATTERN.test(active)) return `profile:${active}`;
  return 'default';
}

export function contextState(device: DeviceLayoutPrefs | undefined, key: string): LayoutContextState {
  return device?.contexts[key] ?? emptyLayoutContext();
}

/** The application-wide default saved on this device for a context. */
export function contextDefaultMode(key: string, context: LayoutContextState, devicePresentationMode: unknown): string | undefined {
  return key === 'default' ? normalizeModeId(devicePresentationMode) : context.defaultMode;
}

// ---------------------------------------------------------------------------------------------------------------
// Built-in example profiles (UX-24-K1). Read-only: duplicate one to change it.

const BUILTIN_TIME = '2026-12-05T00:00:00.000Z';
const builtin = (
  slug: string, name: string, description: string, deviceClass: LayoutDeviceClass, defaultMode: PresentationModeId,
  moduleOverrides: Partial<Record<LayoutModuleId, PresentationModeId>> = {}, presets: Partial<Record<LayoutModuleId, PresetId>> = {},
): LayoutProfile => ({
  id: `builtin:${slug}`, name, description, deviceClass, defaultMode, moduleOverrides: { ...moduleOverrides }, builtIn: true,
  customizations: Object.fromEntries(Object.entries(presets).map(([module, preset]) =>
    [`${module}::${moduleOverrides[module as LayoutModuleId] ?? defaultMode}`, { preset }])),
  version: LAYOUT_STATE_VERSION, createdAt: BUILTIN_TIME, updatedAt: BUILTIN_TIME,
});

export const BUILTIN_LAYOUT_PROFILES: readonly LayoutProfile[] = [
  builtin('everyday_phone', 'Everyday Phone', 'Phone layout everywhere, with clean module defaults for one-handed use.', 'phone', 'phone', {}, { today: 'clean', chores: 'clean', tasks: 'clean' }),
  builtin('desktop_productivity', 'Desktop Productivity', 'Computer workspace with panes and tabs; Music and Notes use their desktop panes.', 'desktop', 'computer'),
  builtin('minimal_distraction', 'Minimal Distraction', 'Simple layout with the Clean preset in daily modules (Minimalist mode will be offered here once it exists).', 'any', 'simple', {}, { today: 'clean', tasks: 'clean', notes: 'clean', calendar: 'clean' }),
  builtin('laboratory_workspace', 'Laboratory Workspace', 'Computer workspace with the Lab in its detailed desktop layout.', 'desktop', 'computer', { lab: 'computer' }, { lab: 'detailed' }),
  builtin('music_focus', 'Music Focus', 'Phone layout with Music in its detailed layout for browsing and the queue.', 'any', 'phone', { music: 'phone' }, { music: 'detailed' }),
  builtin('gaming_creativity', 'Gaming and Creativity', 'Game Menu hub, with the creative studios in the Computer layout.', 'any', 'game_menu', { game_dev: 'game_menu', whiteboard: 'computer', presentations: 'computer', photo_studio: 'computer' }),
  builtin('power_user', 'Detailed Power User', 'Advanced layout with the Power User preset in the busiest modules.', 'desktop', 'advanced', {}, { tasks: 'power', calendar: 'power', chores: 'power', finance: 'power', lab: 'power' }),
];

export function findLayoutProfile(profiles: readonly LayoutProfile[], id: string | null | undefined): LayoutProfile | null {
  if (!id) return null;
  return BUILTIN_LAYOUT_PROFILES.find(profile => profile.id === id) ?? profiles.find(profile => profile.id === id) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Resolution (UX-24-K3)

export type LayoutSource = 'device-override' | 'profile-override' | 'device-default' | 'profile-default' | 'workspace' | 'platform';

export const LAYOUT_SOURCE_LABELS: Record<LayoutSource, string> = {
  'device-override': 'Set for this module on this device',
  'profile-override': 'From the active layout profile',
  'device-default': 'Follows this device’s default layout',
  'profile-default': 'Follows the layout profile’s default',
  workspace: 'Follows the workspace preference',
  platform: 'Planaday’s default',
};

export interface ResolvedLayout {
  mode: PresentationModeId;
  source: LayoutSource;
  /** Preferences that were found but could not apply (a planned or unknown mode), so the UI can say why. */
  skipped: { source: LayoutSource; mode: string; reason: string }[];
}

export interface LayoutResolutionInput {
  context: LayoutContextState;
  /** This device's application-wide default for the context. */
  deviceDefault: string | undefined;
  profile: LayoutProfile | null;
  workspaceInterfaceMode: string | undefined;
}

function unavailableReason(mode: string): string {
  if (isDeliveredPresentationMode(mode)) return '';
  const known = presentationModeDefinition(mode as PresentationModeId);
  return known.id === mode ? `${known.label} is planned and not available yet.` : `“${mode}” is not a layout this version knows.`;
}

function resolveFrom(levels: { source: LayoutSource; mode: string | undefined }[]): ResolvedLayout {
  const skipped: ResolvedLayout['skipped'] = [];
  for (const level of levels) {
    if (!level.mode) continue;
    if (isDeliveredPresentationMode(level.mode)) return { mode: level.mode, source: level.source, skipped };
    skipped.push({ source: level.source, mode: level.mode, reason: unavailableReason(level.mode) });
  }
  return { mode: 'advanced', source: 'platform', skipped };
}

function workspaceMode(interfaceMode: string | undefined): string {
  return interfaceMode === 'simple' ? 'simple' : 'advanced';
}

function shellLevels(input: LayoutResolutionInput): { source: LayoutSource; mode: string | undefined }[] {
  return [
    { source: 'device-default', mode: input.deviceDefault },
    { source: 'profile-default', mode: input.profile?.defaultMode },
    { source: 'workspace', mode: workspaceMode(input.workspaceInterfaceMode) },
  ];
}

/** The shell follows the application-wide default (levels 3–6). */
export function resolveShellLayout(input: LayoutResolutionInput): ResolvedLayout {
  return resolveFrom(shellLevels(input));
}

/** A module follows its override, then the application-wide default (levels 1–6). */
export function resolveModuleLayout(input: LayoutResolutionInput, module: LayoutModuleId): ResolvedLayout {
  return resolveFrom([
    { source: 'device-override', mode: input.context.moduleOverrides[module] },
    { source: 'profile-override', mode: input.profile?.moduleOverrides[module] },
    ...shellLevels(input),
  ]);
}

/** Whether a module follows the application-wide default rather than its own choice. */
export function moduleInherits(input: LayoutResolutionInput, module: LayoutModuleId): boolean {
  const source = resolveModuleLayout(input, module).source;
  return source !== 'device-override' && source !== 'profile-override';
}

/** The customization in effect for a module in a mode: this device's, then the active profile's, then none. */
export function resolveCustomization(input: LayoutResolutionInput, module: LayoutModuleId, mode: PresentationModeId): ModuleCustomization {
  const key = `${module}::${mode}`;
  return input.context.customizations[key] ?? input.profile?.customizations[key] ?? {};
}

// ---------------------------------------------------------------------------------------------------------------
// Changes (UX-24-J4): planned first (to show counts and ask for confirmation), then committed.

export type LayoutChange =
  | { scope: 'global-preserve'; mode: PresentationModeId }
  | { scope: 'global-reset'; mode: PresentationModeId }
  | { scope: 'module'; module: LayoutModuleId; mode: PresentationModeId }
  | { scope: 'modules'; modules: LayoutModuleId[]; mode: PresentationModeId }
  | { scope: 'category'; category: LayoutCategoryId; mode: PresentationModeId }
  | { scope: 'inherit'; modules: LayoutModuleId[] };

export interface LayoutChangePlan {
  /** The context state to save. */
  context: LayoutContextState;
  /** The application-wide default to save, when it changes. */
  deviceDefault?: PresentationModeId;
  /** Modules whose effective layout changes. */
  affected: LayoutModuleId[];
  /** Device overrides this change removes. */
  removedOverrides: LayoutModuleId[];
  /** Bulk and reset changes need the user to confirm what the plan says. */
  requiresConfirmation: boolean;
  summary: string;
  /** The device's own application-wide default is removed (applying a profile, or restoring a state without one). */
  clearDeviceDefault?: boolean;
}

function effectiveModes(input: LayoutResolutionInput): Map<LayoutModuleId, PresentationModeId> {
  return new Map(LAYOUT_MODULES.map(module => [module.id, resolveModuleLayout(input, module.id).mode]));
}

function snapshot(input: LayoutResolutionInput, label: string, now: string): LayoutRestorePoint {
  return {
    savedAt: now, label,
    defaultMode: input.deviceDefault ?? null,
    moduleOverrides: { ...input.context.moduleOverrides },
    activeLayoutProfileId: input.context.activeLayoutProfileId,
  };
}

function requireDelivered(mode: PresentationModeId): void {
  if (!isDeliveredPresentationMode(mode)) throw new Error(`The ${presentationModeDefinition(mode).label} layout is not available yet.`);
}

export function planLayoutChange(input: LayoutResolutionInput, change: LayoutChange, now = new Date().toISOString()): LayoutChangePlan {
  if ('mode' in change) requireDelivered(change.mode);
  const before = effectiveModes(input);
  const overrides = { ...input.context.moduleOverrides };
  let deviceDefault: PresentationModeId | undefined;
  let removed: LayoutModuleId[] = [];
  let label: string;
  let requiresConfirmation = false;
  const setMany = (modules: LayoutModuleId[], mode: PresentationModeId) => { for (const module of modules) overrides[module] = mode; };

  switch (change.scope) {
    case 'global-preserve':
      deviceDefault = change.mode;
      label = `Application layout set to ${presentationModeDefinition(change.mode).label}; module overrides kept`;
      break;
    case 'global-reset':
      deviceDefault = change.mode;
      removed = Object.keys(overrides).filter(isLayoutModuleId);
      for (const key of Object.keys(overrides)) delete overrides[key];
      requiresConfirmation = removed.length > 0;
      label = `Application layout set to ${presentationModeDefinition(change.mode).label}; ${removed.length} module override${removed.length === 1 ? '' : 's'} removed`;
      break;
    case 'module':
      overrides[change.module] = change.mode;
      label = `${LAYOUT_MODULES.find(module => module.id === change.module)?.label ?? change.module} set to ${presentationModeDefinition(change.mode).label}`;
      break;
    case 'modules':
      setMany(change.modules, change.mode);
      requiresConfirmation = change.modules.length > 1;
      label = `${change.modules.length} modules set to ${presentationModeDefinition(change.mode).label}`;
      break;
    case 'category': {
      const modules = layoutModulesInCategory(change.category).map(module => module.id);
      setMany(modules, change.mode);
      requiresConfirmation = modules.length > 1;
      label = `${modules.length} modules set to ${presentationModeDefinition(change.mode).label}`;
      break;
    }
    case 'inherit':
      removed = change.modules.filter(module => module in overrides);
      for (const module of change.modules) delete overrides[module];
      requiresConfirmation = change.modules.length > 1;
      label = `${removed.length} module${removed.length === 1 ? '' : 's'} restored to the default layout`;
      break;
  }

  const context: LayoutContextState = { ...input.context, moduleOverrides: overrides, restorePoint: snapshot(input, 'Before: ' + label, now) };
  const nextInput: LayoutResolutionInput = { ...input, context, deviceDefault: deviceDefault ?? input.deviceDefault };
  const after = effectiveModes(nextInput);
  const affected = LAYOUT_MODULES.map(module => module.id).filter(id => before.get(id) !== after.get(id));
  return { context, ...(deviceDefault ? { deviceDefault } : {}), affected, removedOverrides: removed, requiresConfirmation, summary: label };
}

/** Applying a profile hands the device's own default and overrides to the restore point so the profile takes effect. */
export function planApplyProfile(input: LayoutResolutionInput, profile: LayoutProfile, now = new Date().toISOString()): LayoutChangePlan {
  const before = effectiveModes(input);
  const context: LayoutContextState = {
    ...input.context, moduleOverrides: {}, activeLayoutProfileId: profile.id,
    restorePoint: snapshot(input, `Before applying ${profile.name}`, now),
  };
  const nextInput: LayoutResolutionInput = { ...input, context, profile, deviceDefault: undefined };
  const after = effectiveModes(nextInput);
  return {
    context, affected: LAYOUT_MODULES.map(module => module.id).filter(id => before.get(id) !== after.get(id)),
    removedOverrides: Object.keys(input.context.moduleOverrides).filter(isLayoutModuleId),
    requiresConfirmation: Object.keys(input.context.moduleOverrides).length > 0,
    summary: `Apply the ${profile.name} layout profile`,
    clearDeviceDefault: true,
  };
}

/** Restores the saved restore point and keeps the current state as the new restore point, so it can be undone too. */
export function planRestorePrevious(input: LayoutResolutionInput, now = new Date().toISOString()): (LayoutChangePlan & { deviceDefaultCleared: boolean }) | null {
  const point = input.context.restorePoint;
  if (!point) return null;
  const before = effectiveModes(input);
  const restoredDefault = point.defaultMode && isDeliveredPresentationMode(point.defaultMode) ? point.defaultMode : undefined;
  const context: LayoutContextState = {
    ...input.context, moduleOverrides: { ...point.moduleOverrides }, activeLayoutProfileId: point.activeLayoutProfileId,
    restorePoint: snapshot(input, 'Before restoring the previous layout', now),
  };
  const after = effectiveModes({ ...input, context, deviceDefault: restoredDefault });
  return {
    context, ...(restoredDefault ? { deviceDefault: restoredDefault } : {}), deviceDefaultCleared: !restoredDefault, clearDeviceDefault: !restoredDefault,
    affected: LAYOUT_MODULES.map(module => module.id).filter(id => before.get(id) !== after.get(id)),
    removedOverrides: [], requiresConfirmation: false, summary: `Go back to the layout from before “${point.label.replace(/^Before:?\s*/i, '')}”.`,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Profiles (UX-24-K1, UX-24-K6)

export function createProfileFromCurrent(
  input: LayoutResolutionInput, name: string, id: string, deviceClass: LayoutDeviceClass = 'any', now = new Date().toISOString(),
): LayoutProfile {
  const shell = resolveShellLayout(input);
  const overrides: Record<string, string> = { ...(input.profile?.moduleOverrides ?? {}), ...input.context.moduleOverrides };
  const customizations: Record<string, ModuleCustomization> = { ...(input.profile?.customizations ?? {}), ...input.context.customizations };
  const profile = normalizeLayoutProfile({
    id, name, defaultMode: shell.mode, moduleOverrides: overrides, customizations, deviceClass, createdAt: now, updatedAt: now,
  });
  if (!profile) throw new Error('Give the layout profile a name.');
  return profile;
}

export interface LayoutProfileExport {
  format: typeof LAYOUT_PROFILE_FORMAT;
  version: typeof LAYOUT_STATE_VERSION;
  exportedAt: string;
  profile: Omit<LayoutProfile, 'builtIn'>;
}

/** Only presentation preferences leave the device: no records, credentials, tokens or server addresses exist here. */
export function exportLayoutProfile(profile: LayoutProfile, now = new Date().toISOString()): LayoutProfileExport {
  const clean = normalizeLayoutProfile({ ...profile, id: profile.id.replace(/^builtin:/, 'lp_') });
  if (!clean) throw new Error('This layout profile cannot be exported.');
  return { format: LAYOUT_PROFILE_FORMAT, version: LAYOUT_STATE_VERSION, exportedAt: now, profile: clean };
}

/** Validates an imported profile file. The imported profile gets a new ID so it never replaces an existing one. */
export function importLayoutProfile(text: string, newId: string, now = new Date().toISOString()): { profile: LayoutProfile; warnings: string[] } {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('This file is not a Planaday layout profile.'); }
  if (!isRecord(parsed) || parsed.format !== LAYOUT_PROFILE_FORMAT) throw new Error('This file is not a Planaday layout profile.');
  if (typeof parsed.version !== 'number' || parsed.version > LAYOUT_STATE_VERSION) {
    throw new Error('This layout profile was made by a newer version of Planaday.');
  }
  const profile = normalizeLayoutProfile({ ...(isRecord(parsed.profile) ? parsed.profile : {}), id: newId, createdAt: now, updatedAt: now });
  if (!profile) throw new Error('The layout profile in this file is incomplete.');
  const warnings: string[] = [];
  const unknownModules = Object.keys(profile.moduleOverrides).filter(module => !isLayoutModuleId(module));
  if (unknownModules.length) warnings.push(`${unknownModules.length} module setting${unknownModules.length === 1 ? ' is' : 's are'} for modules this version does not have; they are kept but unused.`);
  const unavailable = [profile.defaultMode, ...Object.values(profile.moduleOverrides)].filter((mode): mode is string => Boolean(mode) && !isDeliveredPresentationMode(mode));
  if (unavailable.length) warnings.push(`${unavailable.length} layout choice${unavailable.length === 1 ? ' uses a layout' : 's use layouts'} not available in this version; they are kept and apply once available.`);
  return { profile, warnings };
}

// ---------------------------------------------------------------------------------------------------------------
// Recommendations (UX-24-K5, UX-24-L7): suggestions only; nothing here changes a preference.

export interface LayoutRecommendationInput {
  platform: 'android' | 'other';
  viewportWidth: number;
  coarsePointer: boolean;
  preference?: 'simplicity' | 'detail' | 'menus' | 'multitasking' | 'touch' | 'customization';
  module?: LayoutModuleId;
}

export interface LayoutRecommendation { mode: PresentationModeId; reason: string }

export function recommendLayouts(input: LayoutRecommendationInput): LayoutRecommendation[] {
  const out: LayoutRecommendation[] = [];
  const add = (mode: PresentationModeId, reason: string) => { if (!out.some(item => item.mode === mode)) out.push({ mode, reason }); };
  switch (input.preference) {
    case 'simplicity': add('simple', 'Essential daily workflows with fewer options on screen.'); break;
    case 'detail': add('advanced', 'Every detailed control and panel in the classic layout.'); break;
    case 'menus': add('game_menu', 'Large menu items you can move through with arrows, a controller or touch.'); break;
    case 'multitasking': add('computer', 'Tabs, side panels and keyboard shortcuts for working across modules.'); break;
    case 'touch': add('phone', 'Bottom navigation, sheets and large touch targets for one hand.'); break;
    case 'customization': add('advanced', 'Use Module customization to choose controls now; the Custom layout (planned) will add free arrangement.'); break;
  }
  if (input.module === 'lab' || input.module === 'spreadsheets' || input.module === 'code_studio') {
    if (input.viewportWidth >= 1024) add('computer', 'Panes keep lists, editors and results visible together on a large screen.');
  }
  if (input.module === 'music' && input.coarsePointer) add('phone', 'Music-first browsing with the mini player and Now Playing in reach.');
  if (input.platform === 'android' || (input.coarsePointer && input.viewportWidth < 768)) add('phone', 'This is a touch screen of phone size.');
  else if (input.viewportWidth >= 1280) add('computer', 'This window is wide enough for side panels and tabs.');
  else if (input.viewportWidth >= 768) add('advanced', 'A medium-size window suits the adaptive classic layout.');
  add('simple', 'Fewest controls, for essential planning.');
  return out.slice(0, 3);
}

// ---------------------------------------------------------------------------------------------------------------
// Assembly (used by AppContext for the shell and by useLayout for modules)

export interface LayoutPreview {
  /** What the banner calls this preview. */
  label: string;
  /** Replaces the application-wide default while previewing. */
  deviceDefault?: PresentationModeId;
  /** Module overrides layered over the saved ones while previewing. */
  moduleOverrides?: Partial<Record<LayoutModuleId, PresentationModeId>>;
  /** Previews a saved or built-in profile as if it were applied. */
  profileId?: string;
  startedAt: string;
}

export function buildLayoutInput(
  settings: { interfaceMode?: string; layoutProfiles?: unknown; familyProfiles?: readonly { id: string }[]; activeProfileId?: string | null },
  devicePrefs: { presentationMode?: unknown; layout?: unknown },
  preview?: LayoutPreview | null,
): { key: string; device: DeviceLayoutPrefs; profiles: LayoutProfile[]; saved: LayoutResolutionInput; effective: LayoutResolutionInput } {
  const key = layoutContextKey(settings);
  const device = normalizeDeviceLayout(devicePrefs.layout);
  const profiles = normalizeLayoutProfiles(settings.layoutProfiles);
  const context = contextState(device, key);
  const saved: LayoutResolutionInput = {
    context,
    deviceDefault: contextDefaultMode(key, context, devicePrefs.presentationMode),
    profile: findLayoutProfile(profiles, context.activeLayoutProfileId),
    workspaceInterfaceMode: settings.interfaceMode,
  };
  if (!preview) return { key, device, profiles, saved, effective: saved };
  const previewProfile = preview.profileId ? findLayoutProfile(profiles, preview.profileId) : null;
  const effective: LayoutResolutionInput = {
    ...saved,
    profile: previewProfile ?? saved.profile,
    deviceDefault: preview.deviceDefault ?? (previewProfile ? undefined : saved.deviceDefault),
    context: {
      ...context,
      moduleOverrides: previewProfile
        ? { ...(preview.moduleOverrides ?? {}) } as Record<string, string>
        : { ...context.moduleOverrides, ...(preview.moduleOverrides ?? {}) } as Record<string, string>,
    },
  };
  return { key, device, profiles, saved, effective };
}
