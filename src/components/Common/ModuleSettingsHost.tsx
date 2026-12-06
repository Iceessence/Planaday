// Prompt 2.4.1 (Checkpoint C): the one host that shows a module's exposed settings in the containers the user chose.
//
// ModuleStage renders this host around every module, so every container works for every module, including modules
// whose own screen has no settings button. With the default choice (a Settings shortcut, or nothing) the host adds no
// markup at all. Otherwise it renders each container with its own structure:
//
//   inline    a card above the content              header   a compact row at the top that scrolls with the module
//   toolbar   a sticky bottom toolbar (arrow keys)  menu     a menu of switches and choices (menuitemcheckbox/radio)
//   dropdown  a non-modal panel under its button    sheet    a modal sheet
//   tab       a Settings tab beside the content     sidebar  a start-side column on wide module areas
//   panel     a collapsible end-side panel          page     a secondary page with Back to the module
//
// The module's content stays mounted in every case (a tab or page only hides it), so drafts, selection, playback,
// timers and scroll position survive opening and closing settings. Every control is the registry's own SettingControl
// or useSettingValue, so values, validation, scope and permissions are the Settings Center's; nothing is copied.
// Placement never grants anything: a setting a module may not expose is never shown.

import React, { createContext, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, PanelRightClose, PanelRightOpen, Settings, SlidersHorizontal } from 'lucide-react';
import { useModulePresentationContext } from '../../core/layout/modulePresentation';
import { LAYOUT_MODULES, type LayoutModuleId } from '../../core/layout/layoutModules';
import {
  PLACEMENT_FALLBACK_TEXT, resolveSettingsPlacement, SIDE_COLUMN_MIN_WIDTH, type SettingsContainer, type SettingsPlacementResolution,
} from '../../core/layout/settingsPlacement';
import { settingDefinition, type SettingDefinition } from '../../core/registry/settingsRegistry';
import { useBackHandler, useBackLayer } from '../../core/backNavigation';
import { ModalDialog } from './ModalDialog';
import { StateMessage } from './Mobile';
import { SettingControl, useSettingValue } from '../Settings/center/SettingControl';
import { MODULE_SETTINGS_PANELS } from '../Settings/center/modulePanels';
import { openSettingsTarget } from '../Settings/center/settingsNavigation';

/** A setting a module may show locally: registered, owned by the module and allowed to be exposed. */
export function localSetting(module: LayoutModuleId, id: string): SettingDefinition | undefined {
  const setting = settingDefinition(id);
  return setting && setting.module === module && setting.localExposure ? setting : undefined;
}

/** One exposed setting: a module panel renders as itself, everything else as the registry control. */
export function ExposedSetting({ setting, compact = false }: { setting: SettingDefinition; compact?: boolean }) {
  if (setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel) {
    const Panel = MODULE_SETTINGS_PANELS[setting.control.panel.modulePanel];
    if (Panel) return <Suspense fallback={<StateMessage kind="loading" title="Loading…" />}><Panel /></Suspense>;
  }
  return <SettingControl setting={setting} showScope={false} compact={compact} />;
}

export interface ModuleSettingsHostApi {
  module: LayoutModuleId;
  label: string;
  resolution: SettingsPlacementResolution;
  /** Opens an on-demand container (the primary one by default). */
  open: (container?: SettingsContainer) => void;
  /** A module screen that offers the containers from its own menu claims the trigger, so no second button appears. */
  claimTrigger: () => () => void;
  openCenter: () => void;
}

const HostContext = createContext<ModuleSettingsHostApi | null>(null);

export function useModuleSettingsHost(): ModuleSettingsHostApi | null {
  return useContext(HostContext);
}

const TRIGGER_TEXT: Partial<Record<SettingsContainer, { text: string; aria: string }>> = {
  menu: { text: 'Quick settings', aria: 'settings menu' },
  dropdown: { text: 'Settings', aria: 'settings dropdown' },
  sheet: { text: 'Settings', aria: 'settings sheet' },
  page: { text: 'Settings', aria: 'settings page' },
  tab: { text: 'Settings', aria: 'settings tab' },
};

/** The module area's width, measured on the stage (the viewport when ResizeObserver is unavailable). */
function useAreaWidth(ref: React.RefObject<HTMLElement | null> | undefined, active: boolean): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  useEffect(() => {
    if (!active) return undefined;
    const element = ref?.current;
    if (element && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(entries => {
        const next = entries[0]?.contentRect.width;
        if (next) setWidth(Math.round(next));
      });
      observer.observe(element);
      return () => observer.disconnect();
    }
    if (typeof window === 'undefined') return undefined;
    const update = () => setWidth(element?.clientWidth || window.innerWidth);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [ref, active]);
  return width;
}

function AllSettingsButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost dp-msh-all" onClick={onClick}>
      <Settings size={14} aria-hidden="true" /> All {label} settings
    </button>
  );
}

function FallbackNotes({ resolution, ids }: { resolution: SettingsPlacementResolution; ids: string[] }) {
  const notes = resolution.placed.filter(item => item.fallback && ids.includes(item.id));
  if (!notes.length) return null;
  const reasons = [...new Set(notes.map(item => item.fallback!))];
  return (
    <p className="dp-msh-note" data-testid="module-settings-fallback">
      {reasons.map(reason => PLACEMENT_FALLBACK_TEXT[reason]).join(' ')}
    </p>
  );
}

function SettingStack({ ids, module, compact = false }: { ids: string[]; module: LayoutModuleId; compact?: boolean }) {
  return (
    <>
      {ids.map(id => {
        const setting = localSetting(module, id);
        return setting ? <ExposedSetting key={id} setting={setting} compact={compact} /> : null;
      })}
    </>
  );
}

// ── Menu ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function focusMenuItem(menu: HTMLElement | null, step: number | 'first' | 'last') {
  const items = Array.from(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
  if (!items.length) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = step === 'first' ? 0 : step === 'last' ? items.length - 1 : (index + step + items.length) % items.length;
  items[next]?.focus();
}

function MenuSetting({ setting }: { setting: SettingDefinition }) {
  const { value, commit } = useSettingValue(setting);
  const control = setting.control;
  if (control.kind === 'toggle') {
    return (
      <button type="button" role="menuitemcheckbox" aria-checked={Boolean(value)} className="dp-msh-menuitem" tabIndex={-1}
        data-setting-id={setting.id} onClick={() => void commit(!value)}>
        <span className="dp-msh-check" aria-hidden="true">{value ? '✓' : ''}</span> {setting.label}
      </button>
    );
  }
  if (control.kind === 'select') {
    const groupId = `dp-msh-group-${setting.id.replace(/[^a-z0-9]/gi, '-')}`;
    return (
      <div role="group" aria-labelledby={groupId} data-setting-id={setting.id}>
        <div id={groupId} className="dp-msh-menu-group">{setting.label}</div>
        {control.options.map(option => (
          <button key={String(option.value)} type="button" role="menuitemradio" aria-checked={String(value) === String(option.value)}
            className="dp-msh-menuitem" tabIndex={-1} onClick={() => void commit(option.value)}>
            <span className="dp-msh-check" aria-hidden="true">{String(value) === String(option.value) ? '●' : ''}</span> {option.label}
          </button>
        ))}
      </div>
    );
  }
  return null;
}

// ── Host ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const ModuleSettingsHost: React.FC<{ measureRef?: React.RefObject<HTMLElement | null>; children: React.ReactNode }> = ({ measureRef, children }) => {
  const context = useModulePresentationContext();
  const module = (context?.module ?? 'today') as LayoutModuleId;
  const mode = context?.mode ?? 'simple';
  const customization = useMemo(() => context?.customization ?? {}, [context?.customization]);
  const label = LAYOUT_MODULES.find(item => item.id === module)?.label ?? 'Module';
  const usesSide = Object.values(customization.settingPlacement ?? {}).some(where => where === 'sidebar' || where === 'panel')
    || customization.settingsExposure === 'sidebar' || customization.settingsExposure === 'panel';
  const width = useAreaWidth(measureRef, usesSide);
  const wide = width >= SIDE_COLUMN_MIN_WIDTH;
  const resolution = useMemo(() => resolveSettingsPlacement(customization, {
    mode, wide, controlOf: id => localSetting(module, id)?.control.kind,
  }), [customization, mode, wide, module]);

  const [claims, setClaims] = useState(0);
  const [openContainer, setOpenContainer] = useState<SettingsContainer | null>(null);
  const [tab, setTab] = useState<'content' | 'settings'>('content');
  const [panelOpen, setPanelOpen] = useState(true);
  const triggerRefs = useRef<Partial<Record<SettingsContainer, HTMLButtonElement | null>>>({});
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const pageHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const baseId = useId();

  const openCenter = useCallback(() => openSettingsTarget({ category: 'module_settings', module }), [module]);
  const has = (container: SettingsContainer) => Boolean(resolution.byContainer[container]?.length);
  const close = useCallback((returnFocus = true) => {
    setOpenContainer(current => {
      if (current && returnFocus) {
        const trigger = triggerRefs.current[current];
        if (trigger) requestAnimationFrame(() => trigger.focus());
      }
      return null;
    });
  }, []);

  const open = useCallback((container?: SettingsContainer) => {
    const target = container ?? resolution.onDemand[0];
    if (!target) { openCenter(); return; }
    if (target === 'tab') { setTab('settings'); return; }
    setOpenContainer(target);
  }, [resolution.onDemand, openCenter]);

  const claimTrigger = useCallback(() => {
    setClaims(count => count + 1);
    return () => setClaims(count => Math.max(0, count - 1));
  }, []);

  const api = useMemo<ModuleSettingsHostApi>(() => ({ module, label, resolution, open, claimTrigger, openCenter }), [module, label, resolution, open, claimTrigger, openCenter]);

  // A container that no longer has settings (the user changed the layout) closes; the tab returns to the content.
  useEffect(() => {
    if (openContainer && !resolution.byContainer[openContainer]?.length) setOpenContainer(null);
    if (tab === 'settings' && !resolution.byContainer.tab?.length) setTab('content');
  }, [resolution, openContainer, tab]);

  // Back closes a dropdown or menu first, then leaves the page or the Settings tab, never the module itself.
  useBackLayer(openContainer === 'menu' || openContainer === 'dropdown', () => close());
  useBackHandler(openContainer === 'page', 'detail', () => { close(); return true; });
  useBackHandler(tab === 'settings', 'detail', () => { setTab('content'); return true; });

  // Outside clicks close a dropdown or menu; Escape closes them from anywhere inside.
  useEffect(() => {
    if (openContainer !== 'menu' && openContainer !== 'dropdown') return undefined;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popoverRef.current?.contains(target) || triggerRefs.current[openContainer]?.contains(target))) return;
      close(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [openContainer, close]);

  useEffect(() => {
    if (openContainer === 'menu') requestAnimationFrame(() => focusMenuItem(popoverRef.current, 'first'));
    else if (openContainer === 'dropdown') requestAnimationFrame(() => popoverRef.current?.querySelector<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')?.focus());
    else if (openContainer === 'page') requestAnimationFrame(() => pageHeadingRef.current?.focus());
  }, [openContainer]);

  if (resolution.access !== 'containers') return <HostContext.Provider value={api}>{children}</HostContext.Provider>;

  const ids = (container: SettingsContainer) => resolution.byContainer[container] ?? [];
  const showTriggers = claims === 0;
  const tabId = `${baseId}-tab`;
  const contentHidden = (has('tab') && tab === 'settings') || openContainer === 'page';

  const onMenuKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); focusMenuItem(popoverRef.current, 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusMenuItem(popoverRef.current, -1); }
    else if (event.key === 'Home') { event.preventDefault(); focusMenuItem(popoverRef.current, 'first'); }
    else if (event.key === 'End') { event.preventDefault(); focusMenuItem(popoverRef.current, 'last'); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Tab') close(false);
  };
  const onToolbarKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.matches('input, select, textarea')) return;
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])'));
    const index = items.indexOf(target);
    const next = event.key === 'Home' ? items[0] : event.key === 'End' ? items[items.length - 1]
      : items[(index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length];
    if (next) { event.preventDefault(); next.focus(); }
  };
  const onTabKey = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'content' : event.key === 'End' ? 'settings' : tab === 'content' ? 'settings' : 'content';
    setTab(next);
    requestAnimationFrame(() => document.getElementById(`${tabId}-${next}`)?.focus());
  };

  const triggerButton = (container: SettingsContainer) => {
    const text = TRIGGER_TEXT[container];
    if (!text || container === 'tab') return null;
    const expanded = openContainer === container;
    const icon = container === 'menu' ? <SlidersHorizontal size={14} aria-hidden="true" /> : <Settings size={14} aria-hidden="true" />;
    return (
      <button key={container} type="button" ref={node => { triggerRefs.current[container] = node; }}
        className="dp-btn dp-btn-sm dp-btn-ghost" data-testid={`module-settings-trigger-${container}`}
        aria-label={`${label} ${text.aria}`}
        aria-haspopup={container === 'menu' ? 'menu' : container === 'sheet' ? 'dialog' : undefined}
        aria-expanded={container === 'menu' || container === 'dropdown' ? expanded : undefined}
        aria-controls={container === 'menu' || container === 'dropdown' ? `${baseId}-${container}` : undefined}
        onClick={() => (expanded ? close() : open(container))}>
        {icon} <span className="dp-module-settings-label">{text.text}</span>
        {container === 'dropdown' && <ChevronDown size={14} aria-hidden="true" />}
        {container === 'page' && <ChevronRight size={14} aria-hidden="true" />}
      </button>
    );
  };

  const sidebar = has('sidebar') ? (
    <aside className="dp-msh-sidebar dp-card" aria-label={`${label} settings`} data-testid="module-settings-sidebar">
      <h2 className="dp-msh-title">Settings</h2>
      <SettingStack ids={ids('sidebar')} module={module} />
      <AllSettingsButton label={label} onClick={openCenter} />
    </aside>
  ) : null;

  const panel = has('panel') ? (
    <aside className="dp-msh-panel dp-card" aria-label={`${label} settings panel`} data-testid="module-settings-panel" data-open={panelOpen ? 'true' : 'false'}>
      <div className="dp-msh-panel-head">
        <h2 className="dp-msh-title">Settings</h2>
        <button type="button" className="dp-icon-btn" aria-expanded={panelOpen} aria-controls={`${baseId}-panel-body`}
          aria-label={panelOpen ? `Collapse the ${label} settings panel` : `Expand the ${label} settings panel`} onClick={() => setPanelOpen(!panelOpen)}>
          {panelOpen ? <PanelRightClose size={16} aria-hidden="true" /> : <PanelRightOpen size={16} aria-hidden="true" />}
        </button>
      </div>
      <div id={`${baseId}-panel-body`} hidden={!panelOpen} className="dp-stack">
        <SettingStack ids={ids('panel')} module={module} />
        <AllSettingsButton label={label} onClick={openCenter} />
      </div>
    </aside>
  ) : null;

  return (
    <HostContext.Provider value={api}>
      <div className="dp-msh" data-testid="module-settings-host" data-module={module}>
        {sidebar}
        <div className="dp-msh-main">
          <div className="dp-msh-bar">
            {has('tab') && (
              <div role="tablist" aria-label={`${label} views`} className="dp-msh-tabs" onKeyDown={onTabKey} data-testid="module-settings-tabs">
                <button type="button" role="tab" id={`${tabId}-content`} aria-selected={tab === 'content'} aria-controls={`${tabId}-content-panel`}
                  tabIndex={tab === 'content' ? 0 : -1} className="dp-msh-tab" onClick={() => setTab('content')}>{label}</button>
                <button type="button" role="tab" id={`${tabId}-settings`} aria-selected={tab === 'settings'} aria-controls={`${tabId}-settings-panel`}
                  tabIndex={tab === 'settings' ? 0 : -1} className="dp-msh-tab" onClick={() => setTab('settings')}>Settings</button>
              </div>
            )}
            {showTriggers && <span className="dp-msh-triggers">{resolution.onDemand.map(triggerButton)}</span>}
            {openContainer === 'menu' && (
              <div ref={popoverRef} id={`${baseId}-menu`} role="menu" aria-label={`${label} quick settings`} className="dp-msh-popover dp-msh-menu dp-card"
                data-testid="module-settings-menu" onKeyDown={onMenuKey}>
                {ids('menu').map(id => {
                  const setting = localSetting(module, id);
                  return setting ? <MenuSetting key={id} setting={setting} /> : null;
                })}
                <div role="separator" className="dp-msh-separator" />
                <button type="button" role="menuitem" tabIndex={-1} className="dp-msh-menuitem" onClick={() => { close(false); openCenter(); }}>
                  <span className="dp-msh-check" aria-hidden="true" /> All {label} settings
                </button>
              </div>
            )}
            {openContainer === 'dropdown' && (
              <div ref={popoverRef} id={`${baseId}-dropdown`} role="dialog" aria-modal="false" aria-label={`${label} settings`}
                className="dp-msh-popover dp-card dp-stack" data-testid="module-settings-dropdown"
                onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}>
                <SettingStack ids={ids('dropdown')} module={module} />
                <FallbackNotes resolution={resolution} ids={ids('dropdown')} />
                <AllSettingsButton label={label} onClick={() => { close(false); openCenter(); }} />
              </div>
            )}
          </div>
          {has('header') && (
            <div className="dp-msh-header" role="group" aria-label={`${label} settings`} data-testid="module-settings-header">
              <SettingStack ids={ids('header')} module={module} compact />
              <button type="button" className="dp-icon-btn" aria-label={`All ${label} settings`} title={`All ${label} settings`} onClick={openCenter}>
                <Settings size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          {has('inline') && (
            <section className="dp-card dp-stack dp-module-settings-inline" aria-label={`${label} settings`} data-testid="module-settings-inline">
              <SettingStack ids={ids('inline')} module={module} />
              <AllSettingsButton label={label} onClick={openCenter} />
            </section>
          )}
          <div className="dp-msh-content" hidden={contentHidden} id={`${tabId}-content-panel`}
            role={has('tab') ? 'tabpanel' : undefined} aria-labelledby={has('tab') ? `${tabId}-content` : undefined}>
            {children}
          </div>
          {has('tab') && (
            <section className="dp-msh-tabpanel dp-stack" role="tabpanel" id={`${tabId}-settings-panel`} aria-labelledby={`${tabId}-settings`}
              hidden={tab !== 'settings'} data-testid="module-settings-tabpanel">
              <SettingStack ids={ids('tab')} module={module} />
              <FallbackNotes resolution={resolution} ids={ids('tab')} />
              <AllSettingsButton label={label} onClick={openCenter} />
            </section>
          )}
          {has('page') && openContainer === 'page' && (
            <section className="dp-msh-page dp-stack" aria-labelledby={`${baseId}-page-title`} data-testid="module-settings-page">
              <div className="dp-msh-page-head">
                <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={() => close()}>
                  <ChevronLeft size={14} aria-hidden="true" /> Back to {label}
                </button>
                <h2 id={`${baseId}-page-title`} ref={pageHeadingRef} tabIndex={-1} className="dp-msh-title">{label} settings</h2>
              </div>
              <SettingStack ids={ids('page')} module={module} />
              <AllSettingsButton label={label} onClick={openCenter} />
            </section>
          )}
          {has('toolbar') && (
            <div className="dp-msh-toolbar" role="toolbar" aria-label={`${label} settings`} data-testid="module-settings-toolbar" onKeyDown={onToolbarKey}>
              <SettingStack ids={ids('toolbar')} module={module} compact />
              <button type="button" className="dp-icon-btn" aria-label={`All ${label} settings`} title={`All ${label} settings`} onClick={openCenter}>
                <Settings size={14} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        {panel}
        {has('sheet') && (
          <ModalDialog open={openContainer === 'sheet'} sheet title={`${label} settings`} onClose={() => close()} footer={(
            <>
              <button type="button" className="dp-btn" onClick={() => { close(false); openCenter(); }}>All {label} settings</button>
              <button type="button" className="dp-btn dp-btn-primary" onClick={() => close()}>Done</button>
            </>
          )}>
            <div className="dp-stack" data-testid="module-settings-sheet">
              <SettingStack ids={ids('sheet')} module={module} />
              <FallbackNotes resolution={resolution} ids={ids('sheet')} />
            </div>
          </ModalDialog>
        )}
      </div>
    </HostContext.Provider>
  );
};

/** For module screens: claim the host's trigger while this screen offers the containers from its own menu. */
export function useClaimSettingsTrigger(host: ModuleSettingsHostApi | null, active: boolean): void {
  const claim = host?.claimTrigger;
  useLayoutEffect(() => (active && claim ? claim() : undefined), [claim, active]);
}
