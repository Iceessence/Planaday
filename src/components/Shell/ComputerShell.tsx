// Prompt 2.4 (UX-24-I1–I10): the Computer presentation.
//
// A desktop workspace: a resizable, collapsible module sidebar (left or right) with pinned modules, the command bar,
// tabs for the modules you have open, an inspector with registered widgets, and a status bar. One module is mounted at
// a time, so a record never has two editors (UX-24-I9); tabs remember where each module was. Every resize handle also
// works from the keyboard, every context menu opens with Shift+F10, and narrow windows reflow: the inspector and then
// the sidebar become overlays.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown, ChevronRight, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Pin, X,
} from 'lucide-react';
import { useApp, useSyncState } from '../../core/AppContext';
import { formatConnectionIndicator } from '../../core/connectionManager';
import {
  LAYOUT_MODULES, layoutModuleForView, type LayoutModuleDefinition, type LayoutModuleId,
} from '../../core/layout/layoutModules';
import { DEFAULT_COMPUTER_STATE, type ComputerWorkspaceState } from '../../core/layout/layoutPrefs';
import { useLayout } from '../../core/layout/useLayout';
import { presentationModeDefinition } from '../../core/presentationMode';
import { widgetDefinition } from '../../core/registry/widgetRegistry';
import type { NavView } from '../../core/types';
import { RegistryIcon } from '../Common/RegistryIcon';
import { ContextMenu, isContextMenuKey, menuPositionFor, type ContextMenuItem, type ContextMenuState } from './ContextMenu';
import { MiniBar } from './MiniBar';
import { MusicMiniPlayer } from './MusicMiniPlayer';
import { Part, RecoveryNav, ShellBanners } from './ShellParts';
import { SHELL_WIDGET_IDS, ShellWidget, useDueCounts } from './ShellWidgets';
import { TopBar } from './TopBar';
import { useShellModules } from './useShellModules';

const SIDEBAR_LIMITS = { min: 200, max: 420 } as const;
const INSPECTOR_LIMITS = { min: 260, max: 640 } as const;
const MAX_TABS = 12;

let landingChecked = false;
/** For tests. */
export function resetComputerLandingForTests(): void { landingChecked = false; }

/**
 * The tabs after opening `view`: a module keeps one tab, which remembers its last view (the Time Suite's clock, alarms,
 * timers and stopwatch share one). Pure, for tests.
 */
export function tabsAfterOpening(tabs: readonly NavView[], view: NavView, max = MAX_TABS): NavView[] {
  if (view === 'custom_tab') return [...tabs];
  const module = layoutModuleForView(view).id;
  const index = tabs.findIndex(tab => layoutModuleForView(tab).id === module);
  if (index >= 0) {
    if (tabs[index] === view) return [...tabs];
    const next = [...tabs];
    next[index] = view;
    return next;
  }
  const next = [...tabs, view];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Keyboard resizing of a separator: arrows step 16 px (64 with Shift), Home and End jump to the limits. Pure. */
export function resizeByKey(key: string, shift: boolean, value: number, limits: { min: number; max: number }, invert = false): number | null {
  const step = shift ? 64 : 16;
  let next: number | null = null;
  if (key === 'ArrowRight' || key === 'ArrowUp') next = value + (invert ? -step : step);
  else if (key === 'ArrowLeft' || key === 'ArrowDown') next = value + (invert ? step : -step);
  else if (key === 'Home') next = limits.min;
  else if (key === 'End') next = limits.max;
  if (next === null) return null;
  return Math.max(limits.min, Math.min(limits.max, Math.round(next)));
}

function startsWithDeepLink(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hash.startsWith('#view/') || window.location.hash.startsWith('#settings');
}

/** Returns focus to the control that opened an overlay once the overlay has closed. */
function refocus(selector: string): void {
  window.requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
}

function useNarrow(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener?.('change', update);
    return () => list.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

/** A vertical separator that resizes a pane with the pointer or the keyboard. */
const PaneResizer: React.FC<{
  label: string;
  value: number;
  limits: { min: number; max: number };
  /** The pane grows when the pointer moves this way. */
  growsTo: 'right' | 'left';
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
}> = ({ label, value, limits, growsTo, onPreview, onCommit }) => {
  const drag = useRef<{ x: number; start: number; last: number } | null>(null);
  const clamp = (next: number) => Math.max(limits.min, Math.min(limits.max, Math.round(next)));
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      tabIndex={0}
      className="dp-cs-resizer"
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
        drag.current = { x: event.clientX, start: value, last: value };
      }}
      onPointerMove={event => {
        if (!drag.current) return;
        const dx = (event.clientX - drag.current.x) * (growsTo === 'right' ? 1 : -1) * (document.documentElement.dir === 'rtl' ? -1 : 1);
        drag.current.last = clamp(drag.current.start + dx);
        onPreview(drag.current.last);
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        const final = drag.current.last;
        drag.current = null;
        onCommit(final);
      }}
      onPointerCancel={() => { if (drag.current) { onPreview(drag.current.start); drag.current = null; } }}
      onKeyDown={event => {
        const next = resizeByKey(event.key, event.shiftKey, value, limits, growsTo === 'left');
        if (next === null) return;
        event.preventDefault();
        onPreview(next);
        onCommit(next);
      }}
      onDoubleClick={() => onCommit(clamp((limits.min + limits.max) / 2))}
    />
  );
};

export const ComputerShell: React.FC<{ main: React.ReactNode }> = ({ main }) => {
  const app = useApp();
  const { activeView, setActiveView, activeCustomTabId, settings } = app;
  const layout = useLayout();
  const state = layout.context.computer;
  const shell = useShellModules();
  const narrow = useNarrow('(max-width: 860px)');
  const medium = useNarrow('(max-width: 1180px)');
  const [focusMode, setFocusMode] = useState(false);
  const [overlaySidebar, setOverlaySidebar] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(state.sidebarWidth);
  const [inspectorWidth, setInspectorWidth] = useState(state.inspectorWidth);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [filter, setFilter] = useState('');
  const [closedGroups, setClosedGroups] = useState<Set<string>>(() => new Set());
  const tabsRef = useRef<HTMLDivElement>(null);

  useEffect(() => setSidebarWidth(state.sidebarWidth), [state.sidebarWidth]);
  useEffect(() => setInspectorWidth(state.inspectorWidth), [state.inspectorWidth]);

  const patch = useCallback((change: Partial<ComputerWorkspaceState>) => { void layout.patchComputer(change); }, [layout]);

  // The landing page applies once, when the app starts in Computer and nothing has been opened yet.
  useEffect(() => {
    if (landingChecked) return;
    landingChecked = true;
    if (!state.landingView || startsWithDeepLink()) return;
    if (typeof performance !== 'undefined' && performance.now() > 30_000) return;
    if (activeView !== (settings.startupView ?? activeView)) return;
    setActiveView(state.landingView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every module you open gets a tab; a module keeps one tab.
  useEffect(() => {
    const next = tabsAfterOpening(state.openTabs, activeView);
    if (next.length !== state.openTabs.length || next.some((tab, index) => tab !== state.openTabs[index])) patch({ openTabs: next });
    setOverlaySidebar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView]);

  const currentModule = layoutModuleForView(activeView);
  const tabs = state.openTabs.filter(view => shell.isVisible(layoutModuleForView(view).id) || view === activeView);

  const closeTab = useCallback((view: NavView) => {
    const remaining = state.openTabs.filter(tab => tab !== view);
    patch({ openTabs: remaining });
    if (layoutModuleForView(view).id === currentModule.id) {
      const index = state.openTabs.indexOf(view);
      const neighbour = remaining[Math.min(index, remaining.length - 1)];
      setActiveView(neighbour ?? 'home');
    }
  }, [currentModule.id, patch, setActiveView, state.openTabs]);

  const togglePin = useCallback((id: LayoutModuleId) => {
    patch({ pinned: state.pinned.includes(id) ? state.pinned.filter(pin => pin !== id) : [...state.pinned, id] });
  }, [patch, state.pinned]);

  const openMenu = (event: React.MouseEvent | React.KeyboardEvent, label: string, items: ContextMenuItem[]) => {
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    const position = 'clientX' in event && event.type === 'contextmenu' ? { x: event.clientX, y: event.clientY } : menuPositionFor(target);
    setMenu({ ...position, label, items, returnFocus: target });
  };

  const moduleMenu = (module: LayoutModuleDefinition): ContextMenuItem[] => [
    { id: 'open', label: `Open ${module.label}`, onSelect: () => shell.open(module.id) },
    { id: 'pin', label: state.pinned.includes(module.id) ? 'Unpin from the sidebar' : 'Pin to the sidebar', onSelect: () => togglePin(module.id) },
    { id: 'settings', label: 'Module settings', onSelect: () => { window.location.hash = `#settings/module/${module.id}`; setActiveView('settings'); } },
    { id: 'layout', label: 'Layout for this module', onSelect: () => { window.location.hash = `#settings/module_customization/${module.id}`; setActiveView('settings'); } },
  ];

  const tabMenu = (view: NavView): ContextMenuItem[] => {
    const module = layoutModuleForView(view);
    return [
      { id: 'close', label: 'Close tab', onSelect: () => closeTab(view) },
      { id: 'close-others', label: 'Close other tabs', disabled: state.openTabs.length < 2, reason: 'No other tabs are open.', onSelect: () => patch({ openTabs: [view] }) },
      { id: 'pin', label: state.pinned.includes(module.id) ? 'Unpin from the sidebar' : 'Pin to the sidebar', onSelect: () => togglePin(module.id) },
      { id: 'landing', label: state.landingView === view ? 'Stop opening this at start' : 'Open this when Planaday starts', onSelect: () => patch(state.landingView === view ? { landingView: undefined } : { landingView: view }) },
    ];
  };

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, view: NavView) => {
    if (isContextMenuKey(event)) { openMenu(event, `${layoutModuleForView(view).label} tab`, tabMenu(view)); return; }
    const buttons = Array.from(tabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    const index = buttons.indexOf(event.currentTarget);
    let next: HTMLButtonElement | undefined;
    if (event.key === 'ArrowRight') next = buttons[(index + 1) % buttons.length];
    else if (event.key === 'ArrowLeft') next = buttons[(index - 1 + buttons.length) % buttons.length];
    else if (event.key === 'Home') next = buttons[0];
    else if (event.key === 'End') next = buttons[buttons.length - 1];
    else if (event.key === 'Delete') { event.preventDefault(); closeTab(view); return; }
    if (next) { event.preventDefault(); next.focus(); next.click(); }
  };

  const collapsed = state.sidebarCollapsed && !overlaySidebar;
  const showSidebar = !focusMode && (!narrow || overlaySidebar);
  const showInspector = !focusMode && state.inspectorOpen;
  const filterWords = filter.trim().toLowerCase();
  const filtered = (modules: LayoutModuleDefinition[]) => (filterWords
    ? modules.filter(module => `${module.label} ${module.purpose} ${(module.aliases ?? []).join(' ')}`.toLowerCase().includes(filterWords))
    : modules);
  const pinned = state.pinned.map(id => LAYOUT_MODULES.find(module => module.id === id)).filter((module): module is LayoutModuleDefinition => Boolean(module && shell.isVisible(module.id)));
  const inspectorWidget = SHELL_WIDGET_IDS.includes(state.inspectorWidget) ? state.inspectorWidget : DEFAULT_COMPUTER_STATE.inspectorWidget;

  const navButton = (module: LayoutModuleDefinition, key: string) => {
    const current = module.id === currentModule.id && activeView !== 'custom_tab';
    return (
      <li key={key}>
        <button type="button" className={`dp-cs-nav-item${current ? ' active' : ''}`} aria-current={current ? 'page' : undefined}
          title={collapsed ? module.label : module.purpose}
          onClick={() => shell.open(module.id)}
          onContextMenu={event => openMenu(event, module.label, moduleMenu(module))}
          onKeyDown={event => { if (isContextMenuKey(event)) openMenu(event, module.label, moduleMenu(module)); }}>
          <RegistryIcon name={module.icon} size={17} />
          <span className="dp-cs-nav-label">{module.label}</span>
          {state.pinned.includes(module.id) && !collapsed && key.startsWith('cat:') && <Pin size={12} className="dp-cs-pin-mark" aria-label="Pinned" />}
        </button>
      </li>
    );
  };

  const sidebar = (
    <aside className="dp-cs-sidebar" aria-label="Modules" data-testid="computer-sidebar"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !overlaySidebar || event.defaultPrevented) return;
        // Escape in a filter with text clears the text first.
        if (event.target instanceof HTMLInputElement && event.target.value) return;
        event.preventDefault();
        event.stopPropagation();
        setOverlaySidebar(false);
        refocus('button[aria-label="Show the module sidebar"]');
      }}>
      <div className="dp-cs-sidebar-head">
        <span className="dp-brand-icon" aria-hidden="true">{(settings.plannerTitle || 'P').charAt(0).toUpperCase()}</span>
        {!collapsed && <strong className="dp-cs-brand">{settings.plannerTitle || 'Planaday'}</strong>}
        <button type="button" className="dp-icon-btn" aria-label={collapsed ? 'Expand the sidebar' : 'Collapse the sidebar'} aria-expanded={!collapsed}
          onClick={() => (narrow ? setOverlaySidebar(false) : patch({ sidebarCollapsed: !state.sidebarCollapsed }))}>
          {state.sidebarSide === 'left'
            ? (collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />)
            : (collapsed ? <PanelRightOpen size={17} aria-hidden="true" /> : <PanelRightClose size={17} aria-hidden="true" />)}
        </button>
      </div>
      {!collapsed && (
        <input type="search" className="dp-input dp-cs-filter" placeholder="Filter modules" aria-label="Filter modules" value={filter} onChange={event => setFilter(event.target.value)} />
      )}
      <nav aria-label="Module navigation" className="dp-cs-nav">
        {pinned.length > 0 && !filterWords && (
          <div className="dp-cs-group">
            {!collapsed && <h2 className="dp-cs-group-title">Pinned</h2>}
            <ul role="list">{pinned.map(module => navButton(module, `pin:${module.id}`))}</ul>
          </div>
        )}
        {shell.byCategory.map(category => {
          const modules = filtered(category.modules);
          if (!modules.length) return null;
          const open = Boolean(filterWords) || !closedGroups.has(category.id);
          return (
            <div className="dp-cs-group" key={category.id}>
              {!collapsed && (
                <button type="button" className="dp-cs-group-title dp-cs-group-toggle" aria-expanded={open}
                  onClick={() => setClosedGroups(prev => { const next = new Set(prev); if (next.has(category.id)) next.delete(category.id); else next.add(category.id); return next; })}>
                  {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />} {category.label}
                </button>
              )}
              {(open || collapsed) && <ul role="list">{modules.map(module => navButton(module, `cat:${module.id}`))}</ul>}
            </div>
          );
        })}
        {shell.customTabs.length > 0 && !filterWords && (
          <div className="dp-cs-group">
            {!collapsed && <h2 className="dp-cs-group-title">Custom tabs</h2>}
            <ul role="list">
              {shell.customTabs.map(tab => {
                const current = activeView === 'custom_tab' && activeCustomTabId === tab.id;
                return (
                  <li key={tab.id}>
                    <button type="button" className={`dp-cs-nav-item${current ? ' active' : ''}`} aria-current={current ? 'page' : undefined} title={tab.name} onClick={() => shell.openCustomTab(tab.id)}>
                      <span aria-hidden="true" className="dp-cs-emoji">{tab.emoji || '▦'}</span>
                      <span className="dp-cs-nav-label">{tab.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </nav>
    </aside>
  );

  const inspector = (
    <aside className="dp-cs-inspector" aria-label="Inspector" data-testid="computer-inspector"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !medium || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        patch({ inspectorOpen: false });
        refocus('[data-cs-toggle="inspector"]');
      }}>
      <div className="dp-cs-inspector-head">
        <label className="visually-hidden" htmlFor="dp-cs-inspector-widget">Inspector shows</label>
        <select id="dp-cs-inspector-widget" className="dp-input dp-cs-inspector-select" value={inspectorWidget} onChange={event => patch({ inspectorWidget: event.target.value })}>
          {SHELL_WIDGET_IDS.map(id => <option key={id} value={id}>{widgetDefinition(id)?.label ?? id}</option>)}
        </select>
        <button type="button" className="dp-icon-btn" aria-label="Close the inspector" onClick={() => patch({ inspectorOpen: false })}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="dp-cs-inspector-body">
        <ShellWidget id={inspectorWidget} showTitle={false} />
        {inspectorWidget !== 'agenda' && <ShellWidget id="agenda" />}
      </div>
    </aside>
  );

  const toolbarButtons = (
    <span className="dp-cs-toolbar-extra">
      <button type="button" data-cs-toggle="inspector" className={`dp-icon-btn${state.inspectorOpen ? ' active' : ''}`} aria-pressed={state.inspectorOpen}
        aria-label={state.inspectorOpen ? 'Hide the inspector' : 'Show the inspector'} title="Inspector" onClick={() => patch({ inspectorOpen: !state.inspectorOpen })}>
        {state.sidebarSide === 'left' ? <PanelRightOpen size={17} aria-hidden="true" /> : <PanelLeftOpen size={17} aria-hidden="true" />}
      </button>
      <button type="button" className={`dp-icon-btn${focusMode ? ' active' : ''}`} aria-pressed={focusMode}
        aria-label={focusMode ? 'Leave focus mode' : 'Focus mode: hide the sidebar, tabs and inspector'} title="Focus mode" onClick={() => setFocusMode(on => !on)}>
        {focusMode ? <Minimize2 size={17} aria-hidden="true" /> : <Maximize2 size={17} aria-hidden="true" />}
      </button>
    </span>
  );

  return (
    <div
      className="dp-app dp-shell-computer"
      data-shell="computer"
      data-cs-side={state.sidebarSide}
      data-cs-collapsed={collapsed ? 'true' : 'false'}
      data-cs-density={state.density}
      data-cs-focus={focusMode ? 'true' : 'false'}
      data-cs-inspector={showInspector ? (medium ? 'overlay' : 'docked') : 'closed'}
      data-cs-sidebar={showSidebar ? (narrow ? 'overlay' : 'docked') : 'hidden'}
      style={{ ['--dp-cs-sidebar-width' as string]: `${collapsed ? 60 : sidebarWidth}px`, ['--dp-cs-inspector-width' as string]: `${inspectorWidth}px` }}
    >
      <a href="#dp-main-content" className="dp-skip-link visually-hidden">Skip to main content</a>
      {showSidebar && <Part area="Sidebar" fallback={<RecoveryNav />}>{sidebar}</Part>}
      {showSidebar && !narrow && !collapsed && (
        <PaneResizer label="Resize the sidebar" value={sidebarWidth} limits={SIDEBAR_LIMITS} growsTo={state.sidebarSide === 'left' ? 'right' : 'left'}
          onPreview={setSidebarWidth} onCommit={value => { setSidebarWidth(value); patch({ sidebarWidth: value }); }} />
      )}
      {overlaySidebar && narrow && <button type="button" className="dp-cs-scrim" aria-label="Close the sidebar" onClick={() => setOverlaySidebar(false)} />}

      <div className="dp-main-col dp-cs-main">
        <Part area="Top bar">
          <TopBar onOpenNavigation={() => setOverlaySidebar(open => !open)} navigationLabel="Show the module sidebar" trailing={toolbarButtons} />
        </Part>
        <Part area="Music player"><MusicMiniPlayer slot="topbar" /></Part>
        <Part area="Mini bar"><MiniBar /></Part>
        <ShellBanners />
        {!focusMode && state.showToolbar && tabs.length > 0 && (
          <div className="dp-cs-tabs" role="tablist" aria-label="Open modules" ref={tabsRef} data-testid="computer-tabs">
            {tabs.map(view => {
              const module = layoutModuleForView(view);
              const selected = module.id === currentModule.id && activeView !== 'custom_tab';
              return (
                <div key={view} className={`dp-cs-tab${selected ? ' active' : ''}`}>
                  <button type="button" role="tab" id={`dp-cs-tab-${module.id}`} aria-selected={selected} aria-controls="dp-cs-panel"
                    tabIndex={selected ? 0 : -1} aria-keyshortcuts="Delete" className="dp-cs-tab-button"
                    onClick={() => setActiveView(view)} onKeyDown={event => onTabKeyDown(event, view)}
                    onAuxClick={event => { if (event.button === 1) { event.preventDefault(); closeTab(view); } }}
                    onContextMenu={event => openMenu(event, `${module.label} tab`, tabMenu(view))}>
                    <RegistryIcon name={module.icon} size={15} />
                    <span>{module.label}</span>
                  </button>
                  <button type="button" className="dp-cs-tab-close" tabIndex={-1} aria-hidden="true" title={`Close ${module.label}`} onClick={() => closeTab(view)}>
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div className="dp-cs-panel" id="dp-cs-panel" role={tabs.length > 0 && !focusMode && state.showToolbar ? 'tabpanel' : undefined}
          aria-labelledby={tabs.length > 0 && !focusMode && state.showToolbar && activeView !== 'custom_tab' ? `dp-cs-tab-${currentModule.id}` : undefined}>
          {main}
        </div>
        <Part area="Music player"><MusicMiniPlayer slot="bottom" /></Part>
        {state.showStatusBar && <ComputerStatusBar module={currentModule} />}
      </div>

      {showInspector && !medium && (
        <PaneResizer label="Resize the inspector" value={inspectorWidth} limits={INSPECTOR_LIMITS} growsTo={state.sidebarSide === 'left' ? 'left' : 'right'}
          onPreview={setInspectorWidth} onCommit={value => { setInspectorWidth(value); patch({ inspectorWidth: value }); }} />
      )}
      {/* Over a narrow window the inspector covers the module, so a click beside it or Escape closes it. */}
      {showInspector && medium && <button type="button" className="dp-cs-scrim dp-cs-scrim-inspector" aria-label="Close the inspector" onClick={() => patch({ inspectorOpen: false })} />}
      {showInspector && <Part area="Inspector">{inspector}</Part>}
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </div>
  );
};

const ComputerStatusBar: React.FC<{ module: LayoutModuleDefinition }> = ({ module }) => {
  const syncState = useSyncState();
  const { runningTimers } = useApp();
  const layout = useLayout();
  const resolved = layout.resolveModule(module.id);
  const due = useDueCounts();
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const connection = useMemo(() => (syncState.connectionIndicator ? formatConnectionIndicator(syncState.connectionIndicator) : null), [syncState.connectionIndicator]);
  return (
    <footer className="dp-cs-status" role="status" aria-live="off" aria-label="Status bar" data-testid="computer-status-bar">
      <span><RegistryIcon name={module.icon} size={13} /> {module.label}</span>
      <span title="Layout of this module">{presentationModeDefinition(resolved.mode).label} layout</span>
      {due.tasks > 0 && <span>{due.tasks} task{due.tasks === 1 ? '' : 's'} due</span>}
      {due.chores > 0 && <span>{due.chores} chore{due.chores === 1 ? '' : 's'} due</span>}
      {runningTimers.length > 0 && <span>{runningTimers.length} timer{runningTimers.length === 1 ? '' : 's'}</span>}
      <span className="dp-cs-status-spacer" />
      <span>{online ? 'Online' : 'Offline'}</span>
      {connection && <span title={connection.label} data-tone={connection.tone}>{connection.shortLabel}</span>}
    </footer>
  );
};

