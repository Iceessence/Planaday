// Prompt 2.4 (UX-24-H3, UX-24-H7, UX-24-I3–I5, UX-24-I10): options for the Game Menu and Computer presentations.
//
// They are stored per device (and per layout context, like every layout preference) and change only how the shells
// look and behave; no record, business setting or module override changes here.

import React, { useEffect, useRef } from 'react';
import { ArrowDown, ArrowUp, RotateCcw, X } from 'lucide-react';
import { LAYOUT_MODULES, type LayoutModuleId } from '../../../core/layout/layoutModules';
import { DEFAULT_COMPUTER_STATE, DEFAULT_GAME_MENU_STATE } from '../../../core/layout/layoutPrefs';
import { useLayout } from '../../../core/layout/useLayout';
import { ACTION_REGISTRY, actionDefinition } from '../../../core/registry/actionRegistry';
import { widgetDefinition } from '../../../core/registry/widgetRegistry';
import type { NavView } from '../../../core/types';
import { SelectInput } from '../../Common/Fields';
import { ListRow, ToggleSwitch } from '../../Common/Mobile';
import { RegistryIcon } from '../../Common/RegistryIcon';
import { SHELL_WIDGET_IDS } from '../../Shell/ShellWidgets';

const Choice: React.FC<{ label: string; value: string; options: Array<[string, string]>; onChange: (value: string) => void; id: string }> = ({ label, value, options, onChange, id }) => (
  <div className="dp-setting-row" data-setting-id={id}>
    <div className="dp-setting-text"><span className="dp-setting-label">{label}</span></div>
    <div className="dp-setting-field">
      <SelectInput label={label} hideLabel value={value} onChange={onChange} options={options.map(([optionValue, optionLabel]) => ({ value: optionValue, label: optionLabel }))} />
    </div>
  </div>
);

const Toggle: React.FC<{ label: string; description?: string; checked: boolean; onChange: (on: boolean) => void; id: string }> = ({ label, description, checked, onChange, id }) => (
  <div data-setting-id={id}>
    <ListRow title={label} subtitle={description} trailing={<ToggleSwitch checked={checked} label={label} hideLabel onChange={onChange} />} />
  </div>
);

function move<T>(list: readonly T[], index: number, step: -1 | 1): T[] {
  const next = [...list];
  const target = index + step;
  if (target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** An ordered list editor: reorder with buttons (keyboard and touch alike), remove, and add from the remaining choices. */
const OrderedPicker: React.FC<{
  label: string;
  values: string[];
  choices: Array<{ id: string; label: string; icon: string }>;
  onChange: (values: string[]) => void;
  max: number;
}> = ({ label, values, choices, onChange, max }) => {
  const byId = new Map(choices.map(choice => [choice.id, choice]));
  const remaining = choices.filter(choice => !values.includes(choice.id));
  return (
    <div className="dp-stack" style={{ gap: 6 }}>
      <strong>{label}</strong>
      {values.length === 0 && <p className="dp-muted" style={{ margin: 0 }}>None chosen.</p>}
      <ol className="dp-shell-picker" aria-label={label}>
        {values.map((id, index) => {
          const choice = byId.get(id);
          if (!choice) return null;
          return (
            <li key={id} className="dp-row" style={{ gap: 6 }}>
              <RegistryIcon name={choice.icon} size={15} />
              <span style={{ flex: 1 }}>{choice.label}</span>
              <button type="button" className="dp-icon-btn" aria-label={`Move ${choice.label} up`} disabled={index === 0} onClick={() => onChange(move(values, index, -1))}><ArrowUp size={14} aria-hidden="true" /></button>
              <button type="button" className="dp-icon-btn" aria-label={`Move ${choice.label} down`} disabled={index === values.length - 1} onClick={() => onChange(move(values, index, 1))}><ArrowDown size={14} aria-hidden="true" /></button>
              <button type="button" className="dp-icon-btn" aria-label={`Remove ${choice.label}`} onClick={() => onChange(values.filter(value => value !== id))}><X size={14} aria-hidden="true" /></button>
            </li>
          );
        })}
      </ol>
      {values.length < max && remaining.length > 0 && (
        <SelectInput label={`Add to ${label.toLowerCase()}`} value="" onChange={value => { if (value) onChange([...values, value]); }}
          options={[{ value: '', label: 'Add…' }, ...remaining.map(choice => ({ value: choice.id, label: choice.label }))]} />
      )}
    </div>
  );
};

const MODULE_CHOICES = LAYOUT_MODULES.filter(module => module.id !== 'custom_tab').map(module => ({ id: module.id, label: module.label, icon: module.icon }));
const ACTION_CHOICES = ACTION_REGISTRY.filter(action => action.controller).map(action => ({ id: action.id, label: action.label, icon: action.icon }));

function useHighlight(settingId: string | undefined) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!settingId || !ref.current) return;
    const row = ref.current.querySelector<HTMLElement>(`[data-setting-id="${settingId}"]`) ?? (ref.current.dataset.settingId === settingId ? ref.current : null);
    row?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [settingId]);
  return ref;
}

export const GameMenuOptions: React.FC<{ settingId?: string }> = ({ settingId }) => {
  const layout = useLayout();
  const state = layout.context.gameMenu;
  const patch = (change: Parameters<typeof layout.patchGameMenu>[0]) => void layout.patchGameMenu(change);
  const ref = useHighlight(settingId);
  return (
    <section className="dp-card dp-stack" style={{ padding: 14 }} ref={ref as React.RefObject<HTMLElement>} id="dp-game-menu-options" data-setting-id="layout.gameMenu" data-testid="game-menu-options">
      <h3 style={{ margin: 0 }}>Game Menu options</h3>
      <p className="dp-muted" style={{ margin: 0 }}>How the menu looks on this device. Modules, records and other layouts are not changed.</p>
      <div className="dp-setting-list">
        <Choice id="layout.gameMenu.orientation" label="Arrangement" value={state.orientation} onChange={value => patch({ orientation: value as typeof state.orientation })}
          options={[['grid', 'Grid of tiles'], ['list', 'List with descriptions'], ['strip', 'Horizontal strip']]} />
        <Choice id="layout.gameMenu.tileSize" label="Tile size" value={state.tileSize} onChange={value => patch({ tileSize: value as typeof state.tileSize })}
          options={[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]} />
        <Choice id="layout.gameMenu.labels" label="Tile labels" value={state.labels} onChange={value => patch({ labels: value as typeof state.labels })}
          options={[['icon-text', 'Icon and name'], ['text', 'Name only'], ['icon', 'Icon only']]} />
        <Choice id="layout.gameMenu.density" label="Spacing" value={state.density} onChange={value => patch({ density: value as typeof state.density })}
          options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]} />
        <Choice id="layout.gameMenu.accent" label="Menu accent" value={state.accent} onChange={value => patch({ accent: value as typeof state.accent })}
          options={[['theme', 'Theme accent'], ['blue', 'Blue'], ['green', 'Green'], ['amber', 'Amber'], ['rose', 'Rose'], ['violet', 'Violet']]} />
      </div>
      <Toggle id="layout.gameMenu.showSummaries" label="Live summaries" description="Show counts such as tasks due, only when there is something to show." checked={state.showSummaries} onChange={on => patch({ showSummaries: on })} />
      <Toggle id="layout.gameMenu.showDescriptions" label="Descriptions" description="Explain each module in the details panel and on large or listed tiles." checked={state.showDescriptions} onChange={on => patch({ showDescriptions: on })} />
      <Toggle id="layout.gameMenu.transitions" label="Animations" description="Short transitions; always off when your system asks for reduced motion." checked={state.transitions} onChange={on => patch({ transitions: on })} />
      <Toggle id="layout.gameMenu.controller" label="Game controller" description="Move with a D-pad or stick, A to open, B to go back, LB and RB to change category. Keyboard and touch always work." checked={state.controller} onChange={on => patch({ controller: on })} />
      <OrderedPicker label="Favorites" values={state.favorites} choices={MODULE_CHOICES} max={24} onChange={favorites => patch({ favorites: favorites as LayoutModuleId[] })} />
      <OrderedPicker label="Quick actions" values={state.quickActions} choices={ACTION_CHOICES} max={12} onChange={quickActions => patch({ quickActions })} />
      <div>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => patch({ ...DEFAULT_GAME_MENU_STATE })}>
          <RotateCcw size={14} aria-hidden="true" /> Restore Game Menu defaults
        </button>
      </div>
    </section>
  );
};

export const ComputerOptions: React.FC<{ settingId?: string }> = ({ settingId }) => {
  const layout = useLayout();
  const state = layout.context.computer;
  const patch = (change: Parameters<typeof layout.patchComputer>[0]) => void layout.patchComputer(change);
  const ref = useHighlight(settingId);
  const landingOptions: Array<[string, string]> = [['', 'Where Planaday usually starts'], ...LAYOUT_MODULES.filter(module => module.id !== 'custom_tab').map(module => [module.views[0], module.label] as [string, string])];
  return (
    <section className="dp-card dp-stack" style={{ padding: 14 }} ref={ref as React.RefObject<HTMLElement>} id="dp-computer-options" data-setting-id="layout.computer" data-testid="computer-options">
      <h3 style={{ margin: 0 }}>Computer options</h3>
      <p className="dp-muted" style={{ margin: 0 }}>How the desktop workspace looks on this device. Drag the pane edges, or focus one and use the arrow keys, to resize.</p>
      <div className="dp-setting-list">
        <Choice id="layout.computer.sidebarSide" label="Sidebar side" value={state.sidebarSide} onChange={value => patch({ sidebarSide: value as typeof state.sidebarSide })}
          options={[['left', 'Left'], ['right', 'Right']]} />
        <Choice id="layout.computer.density" label="Density" value={state.density} onChange={value => patch({ density: value as typeof state.density })}
          options={[['comfortable', 'Comfortable'], ['compact', 'Compact']]} />
        <Choice id="layout.computer.inspectorWidget" label="Inspector shows" value={SHELL_WIDGET_IDS.includes(state.inspectorWidget) ? state.inspectorWidget : 'agenda'} onChange={value => patch({ inspectorWidget: value })}
          options={SHELL_WIDGET_IDS.map(id => [id, widgetDefinition(id)?.label ?? id])} />
        <Choice id="layout.computer.landingView" label="Open at start" value={state.landingView ?? ''} onChange={value => patch(value ? { landingView: value as NavView } : { landingView: undefined })}
          options={landingOptions} />
      </div>
      <Toggle id="layout.computer.sidebarCollapsed" label="Collapsed sidebar" description="Icons only; names appear as tooltips." checked={state.sidebarCollapsed} onChange={on => patch({ sidebarCollapsed: on })} />
      <Toggle id="layout.computer.inspectorOpen" label="Inspector" description="A side panel with your agenda, timers, the next alarm or what is playing." checked={state.inspectorOpen} onChange={on => patch({ inspectorOpen: on })} />
      <Toggle id="layout.computer.showToolbar" label="Module tabs" description="Tabs for the modules you have open." checked={state.showToolbar} onChange={on => patch({ showToolbar: on })} />
      <Toggle id="layout.computer.showStatusBar" label="Status bar" description="The current module, what is due, timers and the connection." checked={state.showStatusBar} onChange={on => patch({ showStatusBar: on })} />
      <OrderedPicker label="Pinned modules" values={state.pinned} choices={MODULE_CHOICES} max={24} onChange={pinned => patch({ pinned: pinned as LayoutModuleId[] })} />
      <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
        Sidebar {state.sidebarWidth} px · inspector {state.inspectorWidth} px · {state.openTabs.length} open tab{state.openTabs.length === 1 ? '' : 's'}.
      </p>
      <div>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => patch({ ...DEFAULT_COMPUTER_STATE, openTabs: [], landingView: undefined })}>
          <RotateCcw size={14} aria-hidden="true" /> Restore Computer defaults
        </button>
      </div>
    </section>
  );
};

/** Action labels for messages elsewhere. */
export const actionLabel = (id: string) => actionDefinition(id)?.label ?? id;
