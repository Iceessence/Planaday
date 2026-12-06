// Prompt 2.4 (UX-24-H2, UX-24-I2): the modules the Game Menu and Computer shells offer, and their live summaries.
//
// The rules are the classic sidebar's: a module appears when it is switched on, not hidden from navigation and
// visible in the workspace's capability (Simple or Advanced). Custom tabs are listed on their own.

import { useMemo, useSyncExternalStore } from 'react';
import { useApp } from '../../core/AppContext';
import { isViewVisibleInInterfaceMode } from '../../core/interfaceMode';
import {
  LAYOUT_CATEGORIES, LAYOUT_MODULES, type LayoutCategoryId, type LayoutModuleDefinition, type LayoutModuleId,
} from '../../core/layout/layoutModules';
import { moduleSummary, type ModuleSummary, type SummaryInput } from '../../core/layout/moduleSummaries';
import { musicPlayer } from '../../core/musicPlayer';
import type { CustomTabDef, NavView } from '../../core/types';

export interface ShellModules {
  modules: LayoutModuleDefinition[];
  byCategory: Array<{ id: LayoutCategoryId; label: string; description: string; icon: string; modules: LayoutModuleDefinition[] }>;
  customTabs: CustomTabDef[];
  isVisible: (module: LayoutModuleId) => boolean;
  open: (module: LayoutModuleId) => void;
  openView: (view: NavView) => void;
  openCustomTab: (tabId: string) => void;
}

export function useShellModules(): ShellModules {
  const { settings, isModuleEnabled, setActiveView, openCustomTab } = useApp();
  return useMemo(() => {
    const hidden = new Set(settings.hiddenSidebarViews ?? []);
    const visible = (module: LayoutModuleDefinition) => {
      if (module.id === 'custom_tab') return false;
      if (module.moduleId && !isModuleEnabled(module.moduleId)) return false;
      const view = module.views[0];
      if (module.views.every(candidate => hidden.has(candidate))) return false;
      return isViewVisibleInInterfaceMode(settings, view, module.moduleId);
    };
    const modules = LAYOUT_MODULES.filter(visible);
    const ids = new Set(modules.map(module => module.id));
    const byCategory = LAYOUT_CATEGORIES
      .map(category => ({ ...category, modules: modules.filter(module => module.category === category.id) }))
      .filter(category => category.modules.length > 0);
    return {
      modules,
      byCategory,
      customTabs: settings.customTabs ?? [],
      isVisible: id => ids.has(id),
      open: id => {
        const module = LAYOUT_MODULES.find(candidate => candidate.id === id);
        if (module) setActiveView(module.views[0]);
      },
      openView: view => setActiveView(view),
      openCustomTab,
    };
  }, [isModuleEnabled, openCustomTab, setActiveView, settings]);
}

/** The music player's current track, for summaries and the Now playing widget. */
export function useNowPlaying(): SummaryInput['nowPlaying'] {
  const snapshot = useSyncExternalStore(musicPlayer.subscribe, musicPlayer.getSnapshot);
  const track = snapshot.currentTrack;
  return useMemo(() => (track ? {
    title: track.title || 'Untitled track',
    ...(track.artist ? { artist: track.artist } : {}),
    playing: Boolean(snapshot.playing || snapshot.buffering),
  } : null), [snapshot.buffering, snapshot.playing, track]);
}

/** Live summaries for the given modules, recomputed when records, timers or playback change. */
export function useModuleSummaries(ids: readonly LayoutModuleId[]): Map<LayoutModuleId, ModuleSummary> {
  const { records, logicalToday, runningTimers, trashedRecords } = useApp();
  const nowPlaying = useNowPlaying();
  const key = ids.join('|');
  return useMemo(() => {
    const input: SummaryInput = {
      records, today: logicalToday, now: new Date(), runningTimers, nowPlaying, trashCount: trashedRecords.length,
    };
    const out = new Map<LayoutModuleId, ModuleSummary>();
    for (const id of key.split('|') as LayoutModuleId[]) {
      if (!id) continue;
      const summary = moduleSummary(id, input);
      if (summary) out.set(id, summary);
    }
    return out;
  }, [key, logicalToday, nowPlaying, records, runningTimers, trashedRecords.length]);
}
