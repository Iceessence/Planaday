// Prompt 2.1 (PHONE-02, LAYOUT-02-01 foundation): presentation modes.
//
// A presentation mode decides how Planaday is laid out. It is kept apart from what the user may do: capability
// (Simple's reduced feature set or Advanced's full set), entitlement, workspace and account permissions, feature
// availability and navigation preferences are unchanged by it, and every mode uses the same data, services and
// native bridges.
//
// Stable identifiers cover the complete seven-mode set so that preferences, layouts and future registries never
// need renaming. Simple, Advanced and Phone (Prompt 2.1) and Game Menu and Computer (Prompt 2.4) are delivered;
// Minimalist and Custom are registered as planned and are not offered anywhere until their prompts implement them.
//
// Precedence: an explicit choice saved on this device (an Android phone may use Phone while a Windows computer of the
// same account uses Advanced), then the workspace preference (`settings.interfaceMode`), then Advanced. An existing
// installation is never switched silently; Phone is only recommended on Android until the user chooses.

import type { AppSettings, InterfaceMode } from './types';

export type PresentationModeId = 'simple' | 'advanced' | 'phone' | 'game_menu' | 'computer' | 'minimalist' | 'custom';

export interface PresentationModeDefinition {
  id: PresentationModeId;
  label: string;
  description: string;
  /** What the user can do in this mode. Every delivered mode except Simple has the full Advanced capability. */
  capability: InterfaceMode;
  /** Delivered modes can be selected; planned ones are reserved identifiers only. */
  status: 'delivered' | 'planned';
  /** The layout family the shell renders. */
  layout: 'adaptive' | 'mobile';
}

export const PRESENTATION_MODES: readonly PresentationModeDefinition[] = [
  {
    id: 'simple', label: 'Simple', capability: 'simple', status: 'delivered', layout: 'adaptive',
    description: 'The essential planner: Calendar, Today, Notes, Tasks, Chores and Diary, plus anything you switch on.',
  },
  {
    id: 'advanced', label: 'Advanced', capability: 'advanced', status: 'delivered', layout: 'adaptive',
    description: 'Every module and detailed control, laid out for the size of the window.',
  },
  {
    id: 'phone', label: 'Phone', capability: 'advanced', status: 'delivered', layout: 'mobile',
    description: 'Everything in Advanced, arranged for one hand: bottom navigation, sheets, large controls and Back.',
  },
  {
    id: 'game_menu', label: 'Game Menu', capability: 'advanced', status: 'delivered', layout: 'adaptive',
    description: 'Everything in Advanced as a menu: large category tiles with live summaries, details and quick actions, moved through with arrows, a controller or touch.',
  },
  {
    id: 'computer', label: 'Computer', capability: 'advanced', status: 'delivered', layout: 'adaptive',
    description: 'Everything in Advanced as a desktop workspace: a resizable module sidebar, tabs, an inspector, a status bar, context menus and keyboard control.',
  },
  { id: 'minimalist', label: 'Minimalist', capability: 'advanced', status: 'planned', layout: 'adaptive', description: 'Reserved.' },
  { id: 'custom', label: 'Custom', capability: 'advanced', status: 'planned', layout: 'adaptive', description: 'Reserved.' },
] as const;

const BY_ID = new Map(PRESENTATION_MODES.map(mode => [mode.id, mode]));

export function presentationModeDefinition(id: PresentationModeId): PresentationModeDefinition {
  return BY_ID.get(id) ?? BY_ID.get('advanced')!;
}

/** The modes a user can choose now. */
export function selectablePresentationModes(): PresentationModeDefinition[] {
  return PRESENTATION_MODES.filter(mode => mode.status === 'delivered');
}

export function isDeliveredPresentationMode(id: unknown): id is PresentationModeId {
  return typeof id === 'string' && BY_ID.get(id as PresentationModeId)?.status === 'delivered';
}

/** Resolves the mode in effect: the device's explicit choice, then the workspace preference, then Advanced. */
export function resolvePresentationMode(
  settings: Pick<AppSettings, 'interfaceMode'> | null | undefined,
  devicePreference: unknown,
): PresentationModeId {
  if (isDeliveredPresentationMode(devicePreference)) return devicePreference;
  return settings?.interfaceMode === 'simple' ? 'simple' : 'advanced';
}

/** The capability a mode grants; the shell and every module read capability, never the presentation mode. */
export function capabilityForPresentation(id: PresentationModeId): InterfaceMode {
  return presentationModeDefinition(id).capability;
}

/**
 * What choosing a mode writes: the device preference, and the workspace capability it implies. Nothing else
 * changes: data, credentials, drafts, module access, schedules and playback are untouched.
 */
export function presentationModeChoice(id: PresentationModeId): {
  device: { presentationMode: PresentationModeId };
  settings: Pick<AppSettings, 'interfaceMode'>;
} {
  if (!isDeliveredPresentationMode(id)) throw new Error(`The ${presentationModeDefinition(id).label} mode is not available yet.`);
  return { device: { presentationMode: id }, settings: { interfaceMode: capabilityForPresentation(id) } };
}

/** Phone is recommended, never applied, on an Android installation that has not chosen a mode on this device. */
export function shouldRecommendPhoneMode(platform: string, devicePreference: unknown): boolean {
  return platform === 'android' && !isDeliveredPresentationMode(devicePreference);
}

/** The platform a recommendation is made for: the Android app reports itself through its native bridge. */
export function presentationPlatform(): 'android' | 'other' {
  if (typeof window === 'undefined') return 'other';
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  return cap?.isNativePlatform?.() && (cap.getPlatform?.() ?? 'android') === 'android' ? 'android' : 'other';
}
