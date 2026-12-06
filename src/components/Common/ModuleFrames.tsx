// Prompt 2.4 (UX-24-J7, UX-24-H, UX-24-I): Game Menu and Computer for one module.
//
// A user can give a single module the Game Menu or Computer layout while the rest of the app uses another one. The
// module then gets that layout's frame around its own screen:
//   Game Menu  a menu band above the module: its summary and large tiles for its actions and its settings, moved
//              through with arrow keys, Tab, a controller (through the app's normal focus) or touch;
//   Computer   a compact toolbar of the module's actions and a widgets panel beside the module on wide windows.
// The module screen inside is unchanged, every action runs through the registered action path, and the frames are
// only drawn when the app itself uses a different layout (the app-wide shells already provide them).

import React, { useEffect, useRef, useState } from 'react';
import { PanelRightClose, PanelRightOpen, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { layoutModule, type LayoutModuleId } from '../../core/layout/layoutModules';
import type { PresentationModeId } from '../../core/presentationMode';
import { actionsForModule } from '../../core/registry/actionRegistry';
import { useRunAction } from '../../core/registry/useActions';
import { WIDGET_REGISTRY } from '../../core/registry/widgetRegistry';
import { ShellWidget } from '../Shell/ShellWidgets';
import { ARROW_DIRECTIONS, moveFocus, ownsArrowKeys } from '../Shell/spatialFocus';
import { useModuleSummaries } from '../Shell/useShellModules';
import { RegistryIcon } from './RegistryIcon';

/** The frame a module draws for its own layout, or none when the app-wide shell already provides it. */
export function moduleFrameFor(mode: PresentationModeId, shellMode: PresentationModeId): 'game_menu' | 'computer' | null {
  if (mode === shellMode) return null;
  return mode === 'game_menu' || mode === 'computer' ? mode : null;
}

function openModuleSettings(module: LayoutModuleId, setActiveView: (view: 'settings') => void) {
  window.location.hash = `#settings/module/${module}`;
  setActiveView('settings');
}

export const ModuleMenuBand: React.FC<{ module: LayoutModuleId }> = ({ module }) => {
  const { setActiveView } = useApp();
  const { run, availability } = useRunAction();
  const definition = layoutModule(module);
  const summary = useModuleSummaries([module]).get(module);
  const actions = actionsForModule(module).filter(action => action.handled).slice(0, 6);
  const ref = useRef<HTMLElement>(null);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const direction = ARROW_DIRECTIONS[event.key];
    if (!direction || ownsArrowKeys(event.target as Element) || !ref.current) return;
    if (moveFocus(ref.current, direction)) event.preventDefault();
  };

  return (
    <nav className="dp-module-menu-band" aria-label={`${definition.label} menu`} data-testid="module-menu-band" ref={ref} onKeyDown={onKeyDown}>
      <div className="dp-mmb-head">
        <span className="dp-mmb-icon" aria-hidden="true"><RegistryIcon name={definition.icon} size={24} /></span>
        <div className="dp-mmb-title">
          <strong>{definition.label}</strong>
          <span className={summary?.attention ? 'dp-mmb-attention' : 'dp-muted'}>{summary?.text ?? definition.purpose}</span>
        </div>
      </div>
      <ul className="dp-mmb-tiles" role="list">
        {actions.map(action => {
          const state = availability(action.id);
          return (
            <li key={action.id}>
              <button type="button" className="dp-mmb-tile" data-gm-focus disabled={!state.available} title={state.available ? action.description : state.reason}
                onClick={() => void run(action.id)}>
                <RegistryIcon name={action.icon} size={20} />
                <span>{action.label}</span>
              </button>
            </li>
          );
        })}
        <li>
          <button type="button" className="dp-mmb-tile dp-mmb-tile-quiet" data-gm-focus onClick={() => openModuleSettings(module, setActiveView)}>
            <SlidersHorizontal size={20} aria-hidden="true" />
            <span>Layout and settings</span>
          </button>
        </li>
      </ul>
    </nav>
  );
};

function useWide(query = '(min-width: 1100px)'): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(query);
    const update = () => setWide(list.matches);
    list.addEventListener?.('change', update);
    return () => list.removeEventListener?.('change', update);
  }, [query]);
  return wide;
}

/** Widgets the module's panel shows: its own inspector widgets, otherwise today's agenda. */
export function moduleFrameWidgets(module: LayoutModuleId): string[] {
  const own = WIDGET_REGISTRY.filter(widget => widget.module === module && widget.hosts.includes('computer_inspector')).map(widget => widget.id);
  return own.length ? own : ['agenda'];
}

export const ModuleWorkspaceFrame: React.FC<{ module: LayoutModuleId; children: React.ReactNode }> = ({ module, children }) => {
  const { setActiveView } = useApp();
  const { run, availability } = useRunAction();
  const definition = layoutModule(module);
  const wide = useWide();
  const [panel, setPanel] = useState<boolean | null>(null);
  const showPanel = panel ?? wide;
  const actions = actionsForModule(module).filter(action => action.handled).slice(0, 8);
  const toolbar = useRef<HTMLDivElement>(null);

  // Toolbar keyboard pattern: arrow keys, Home and End move between its buttons.
  const onToolbarKey = (event: React.KeyboardEvent) => {
    const buttons = Array.from(toolbar.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (event.key === 'ArrowRight') next = buttons[(index + 1) % buttons.length];
    else if (event.key === 'ArrowLeft') next = buttons[(index - 1 + buttons.length) % buttons.length];
    else if (event.key === 'Home') next = buttons[0];
    else if (event.key === 'End') next = buttons[buttons.length - 1];
    if (next) { event.preventDefault(); next.focus(); }
  };

  return (
    <div className="dp-module-workspace" data-testid="module-workspace" data-panel={showPanel ? 'open' : 'closed'}>
      <div className="dp-mws-toolbar" role="toolbar" aria-label={`${definition.label} tools`} ref={toolbar} onKeyDown={onToolbarKey}>
        <span className="dp-mws-title"><RegistryIcon name={definition.icon} size={16} /> {definition.label}</span>
        {actions.map(action => {
          const state = availability(action.id);
          return (
            <button key={action.id} type="button" className="dp-btn dp-btn-sm" disabled={!state.available} title={state.available ? action.description : state.reason}
              onClick={() => void run(action.id)}>
              <RegistryIcon name={action.icon} size={14} /> {action.label}
            </button>
          );
        })}
        <span className="dp-mws-spacer" />
        <button type="button" className="dp-icon-btn" aria-pressed={showPanel} aria-label={showPanel ? 'Hide the widgets panel' : 'Show the widgets panel'}
          title="Widgets panel" onClick={() => setPanel(!showPanel)}>
          {showPanel ? <PanelRightClose size={16} aria-hidden="true" /> : <PanelRightOpen size={16} aria-hidden="true" />}
        </button>
        <button type="button" className="dp-icon-btn" aria-label={`${definition.label} layout and settings`} title="Layout and settings"
          onClick={() => openModuleSettings(module, setActiveView)}>
          <SlidersHorizontal size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="dp-mws-body">
        <div className="dp-mws-content">{children}</div>
        {showPanel && (
          <aside className="dp-mws-panel" aria-label={`${definition.label} widgets`}>
            {moduleFrameWidgets(module).map(id => <ShellWidget key={id} id={id} />)}
          </aside>
        )}
      </div>
    </div>
  );
};
