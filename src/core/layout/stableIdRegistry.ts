// Prompt 2.4.1A4 (Checkpoint N): which stable IDs are current, from the registries (see stableIds.ts).

import { ACTION_REGISTRY } from '../registry/actionRegistry';
import { MODULE_SURFACES } from '../registry/moduleSurfaces';
import { SETTINGS_REGISTRY } from '../registry/settingsRegistry';
import { WIDGET_REGISTRY } from '../registry/widgetRegistry';
import { LAYOUT_MODULES } from './layoutModules';
import { PLACEMENTS } from './layoutPrefs';
import { CONTAINER_KINDS } from './placementContracts';
import type { StableIdKind } from './stableIds';

let sets: Partial<Record<StableIdKind, ReadonlySet<string>>> | null = null;

function currentSets(): Partial<Record<StableIdKind, ReadonlySet<string>>> {
  sets ??= {
    module: new Set(LAYOUT_MODULES.map(module => module.id)),
    view: new Set(LAYOUT_MODULES.flatMap(module => module.views)),
    action: new Set(ACTION_REGISTRY.map(action => action.id)),
    setting: new Set(SETTINGS_REGISTRY.map(setting => setting.id)),
    widget: new Set(WIDGET_REGISTRY.map(widget => widget.id)),
    surface: new Set(MODULE_SURFACES.map(element => element.id)),
    placement: new Set(PLACEMENTS.map(placement => placement.id)),
    container: new Set(CONTAINER_KINDS.map(kind => kind.id)),
  };
  return sets;
}

/** Whether a registry holds the ID now. Features are checked by the capability gate instead (the app does not load them). */
export function isCurrentId(kind: StableIdKind, id: string): boolean {
  return currentSets()[kind]?.has(id) ?? false;
}

export function currentIds(kind: StableIdKind): readonly string[] {
  return [...(currentSets()[kind] ?? [])];
}
