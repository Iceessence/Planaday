// Prompt 2.4 (UX-24-H1–H10): the Game Menu presentation.
//
// A menu hub (categories, tiles, the selected module's details and quick actions) replaces the sidebar. Opening a
// tile shows the module full-width under a slim menu bar; Escape, the Menu button, controller B and system Back
// (after the module's own Back steps) return to the hub. The module stays mounted behind the hub, so returning to the
// menu never loses a draft. Arrow keys and the D-pad move between tiles; Tab keeps its normal order and text fields
// keep their keys, so there is no keyboard trap.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, Gamepad2, LayoutGrid, Settings2, Star } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { useBackHandler } from '../../core/backNavigation';
import {
  isLayoutModuleId, LAYOUT_MODULES, layoutCategory, layoutModuleForView, type LayoutCategoryId, type LayoutModuleDefinition, type LayoutModuleId,
} from '../../core/layout/layoutModules';
import type { GameMenuState } from '../../core/layout/layoutPrefs';
import { useLayout } from '../../core/layout/useLayout';
import { actionDefinition, actionsForModule } from '../../core/registry/actionRegistry';
import { useRunAction } from '../../core/registry/useActions';
import { RegistryIcon } from '../Common/RegistryIcon';
import { MiniBar } from './MiniBar';
import { MusicMiniPlayer } from './MusicMiniPlayer';
import { Part, RecoveryNav, ShellBanners } from './ShellParts';
import { TopBar } from './TopBar';
import { ARROW_DIRECTIONS, dialogIsOpen, moveFocus, ownsArrowKeys, type Direction } from './spatialFocus';
import { useGamepadNavigation } from './useGamepad';
import { useModuleSummaries, useShellModules, type ShellModules } from './useShellModules';

type HubSection = 'favorites' | 'custom_tabs' | LayoutCategoryId;

/** Actions shown for a module: the ones its module performs, in registry order. */
export function moduleQuickActions(module: LayoutModuleId, limit = 4): string[] {
  return actionsForModule(module).filter(action => action.controller).slice(0, limit).map(action => action.id);
}

function startsWithDeepLink(): boolean {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash;
  return hash.startsWith('#view/') || hash.startsWith('#settings');
}

export const GameMenuShell: React.FC<{ main: React.ReactNode }> = ({ main }) => {
  const { activeView } = useApp();
  const layout = useLayout();
  const state = layout.context.gameMenu;
  const [hubOpen, setHubOpen] = useState(() => !startsWithDeepLink());
  const firstView = useRef(true);
  const moduleBarRef = useRef<HTMLDivElement>(null);

  // Any navigation (a tile, search, the command palette, a deep link, a record link) shows the module.
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    setHubOpen(false);
  }, [activeView]);

  useEffect(() => {
    if (hubOpen) return;
    // Move focus into the module only when it was in the hub, so a record link or search keeps its own focus.
    const active = document.activeElement;
    if (!active || active === document.body || active.closest('.dp-gm-hub')) {
      document.getElementById('dp-main-content')?.focus({ preventScroll: true });
    }
  }, [hubOpen]);

  const openHub = useCallback(() => setHubOpen(true), []);
  useBackHandler(!hubOpen, 'shell', () => { setHubOpen(true); return true; });

  // Escape returns to the menu when nothing else wants it: no dialog, menu or text field.
  useEffect(() => {
    if (hubOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (dialogIsOpen() || ownsArrowKeys(document.activeElement)) return;
      if (document.activeElement?.closest('[role="menu"], [role="listbox"], details[open], [data-escape-local]')) return;
      event.preventDefault();
      setHubOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hubOpen]);

  const module = layoutModuleForView(activeView);
  const accent = state.accent === 'theme' ? undefined : state.accent;

  return (
    <div
      className="dp-app dp-shell-game"
      data-shell="game_menu"
      data-gm-view={hubOpen ? 'hub' : 'module'}
      data-gm-orientation={state.orientation}
      data-gm-density={state.density}
      data-gm-labels={state.labels}
      data-gm-tile={state.tileSize}
      data-gm-accent={accent}
      data-gm-transitions={state.transitions ? 'on' : 'off'}
    >
      <a href={hubOpen ? '#dp-gm-hub' : '#dp-main-content'} className="dp-skip-link visually-hidden">
        {hubOpen ? 'Skip to the menu' : 'Skip to main content'}
      </a>
      <div className="dp-main-col">
        <Part area="Top bar"><TopBar onOpenNavigation={openHub} navigationLabel="Open the Game Menu" /></Part>
        <Part area="Music player"><MusicMiniPlayer slot="topbar" /></Part>
        <Part area="Mini bar"><MiniBar /></Part>
        <ShellBanners />

        {hubOpen && (
          <Part area="Game Menu" fallback={<RecoveryNav />}>
            <GameMenuHub state={state} currentModule={module.id} onResume={() => setHubOpen(false)} />
          </Part>
        )}

        <div className="dp-gm-module" hidden={hubOpen}>
          <div className="dp-gm-module-bar" ref={moduleBarRef} role="navigation" aria-label="Game Menu">
            <button type="button" className="dp-btn dp-gm-back" onClick={openHub} aria-keyshortcuts="Escape" data-testid="game-menu-open-hub">
              <ChevronLeft size={18} aria-hidden="true" /> Menu
            </button>
            <span className="dp-gm-crumb">
              <span className="dp-gm-crumb-category">{layoutCategory(module.category).label}</span>
              <span aria-hidden="true"> › </span>
              <RegistryIcon name={module.icon} size={16} />
              <strong>{module.label}</strong>
            </span>
            <ModuleActionButtons module={module.id} />
          </div>
          {main}
        </div>
        <Part area="Music player"><MusicMiniPlayer slot="bottom" /></Part>
      </div>
    </div>
  );
};

const ModuleActionButtons: React.FC<{ module: LayoutModuleId }> = ({ module }) => {
  const { run, availability } = useRunAction();
  const ids = moduleQuickActions(module, 3);
  if (!ids.length) return null;
  return (
    <span className="dp-gm-module-actions">
      {ids.map(id => {
        const action = actionDefinition(id)!;
        const available = availability(id);
        return (
          <button key={id} type="button" className="dp-btn dp-btn-sm" disabled={!available.available}
            title={available.available ? action.description : available.reason} onClick={() => void run(id)}>
            <RegistryIcon name={action.icon} size={15} /> <span className="dp-gm-action-label">{action.label}</span>
          </button>
        );
      })}
    </span>
  );
};

// ── the hub ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const GameMenuHub: React.FC<{ state: GameMenuState; currentModule: LayoutModuleId | null; onResume: () => void }> = ({ state, currentModule, onResume }) => {
  const shell = useShellModules();
  const layout = useLayout();
  const { setActiveView, activeView, settings } = useApp();
  const { run, availability } = useRunAction();
  const rootRef = useRef<HTMLDivElement>(null);

  const favorites = useMemo(() => state.favorites
    .map(id => LAYOUT_MODULES.find(module => module.id === id))
    .filter((module): module is LayoutModuleDefinition => Boolean(module && shell.isVisible(module.id))), [shell, state.favorites]);

  const sections = useMemo(() => {
    const list: Array<{ id: HubSection; label: string; icon: string; modules: LayoutModuleDefinition[] }> = [];
    if (favorites.length) list.push({ id: 'favorites', label: 'Favorites', icon: 'star', modules: favorites });
    for (const category of shell.byCategory) list.push({ id: category.id, label: category.label, icon: category.icon, modules: category.modules });
    return list;
  }, [favorites, shell.byCategory]);
  const hasCustomTabs = shell.customTabs.length > 0;

  const initialSection = useMemo<HubSection>(() => {
    if (currentModule && !favorites.some(module => module.id === currentModule)) {
      const owning = sections.find(section => section.id !== 'favorites' && section.modules.some(module => module.id === currentModule));
      if (owning && !favorites.length) return owning.id;
    }
    return sections[0]?.id ?? 'planning';
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sectionId, setSectionId] = useState<HubSection>(initialSection);
  const section = sections.find(candidate => candidate.id === sectionId) ?? sections[0];
  const [focused, setFocused] = useState<LayoutModuleId | null>(currentModule);
  const summaries = useModuleSummaries(useMemo(() => (section?.modules ?? []).map(module => module.id).concat(focused ? [focused] : []), [focused, section]));

  // Opening the hub puts focus on the current module's tile, or the first tile.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const target = (currentModule && root.querySelector<HTMLElement>(`[data-gm-tile="${currentModule}"]`))
      || root.querySelector<HTMLElement>('[data-gm-tile]')
      || root.querySelector<HTMLElement>('[data-gm-focus]');
    target?.focus({ preventScroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sectionIds = useMemo<HubSection[]>(() => [...sections.map(candidate => candidate.id), ...(hasCustomTabs ? ['custom_tabs' as const] : [])], [hasCustomTabs, sections]);
  const stepSection = useCallback((step: 1 | -1) => {
    const index = sectionIds.indexOf(sectionId);
    const next = sectionIds[(index + step + sectionIds.length) % sectionIds.length];
    if (!next) return;
    setSectionId(next);
    requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>('[data-gm-tile]')?.focus());
  }, [sectionId, sectionIds]);

  const openModule = useCallback((id: LayoutModuleId) => {
    const module = LAYOUT_MODULES.find(candidate => candidate.id === id);
    if (!module) return;
    if (module.views.includes(activeView)) onResume();
    else shell.open(id);
  }, [activeView, onResume, shell]);

  const toggleFavorite = useCallback((id: LayoutModuleId) => {
    const next = state.favorites.includes(id) ? state.favorites.filter(candidate => candidate !== id) : [...state.favorites, id];
    void layout.patchGameMenu({ favorites: next });
  }, [layout, state.favorites]);

  const move = useCallback((direction: Direction) => {
    if (rootRef.current) moveFocus(rootRef.current, direction);
  }, []);

  useGamepadNavigation(state.controller, {
    move,
    activate: () => {
      const element = document.activeElement;
      if (element instanceof HTMLElement && rootRef.current?.contains(element)) element.click();
    },
    back: () => { if (currentModule) onResume(); },
    previousCategory: () => stepSection(-1),
    nextCategory: () => stepSection(1),
    menu: () => rootRef.current?.querySelector<HTMLElement>('[data-gm-tile]')?.focus(),
  });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as Element;
    if (ownsArrowKeys(target)) return;
    const direction = ARROW_DIRECTIONS[event.key];
    if (direction) {
      if (rootRef.current && moveFocus(rootRef.current, direction)) event.preventDefault();
      return;
    }
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault();
      stepSection(event.key === 'PageDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      const tile = target.closest('[data-gm-tile]');
      if (tile) {
        rootRef.current?.querySelector<HTMLElement>(`[data-gm-section="${sectionId}"]`)?.focus();
      } else if (currentModule) {
        onResume();
      }
      return;
    }
    const tile = target.closest<HTMLElement>('[data-gm-tile]');
    if (tile && (event.key === 'f' || event.key === 'F') && !event.shiftKey) {
      const id = tile.dataset.gmTile;
      if (isLayoutModuleId(id)) { event.preventDefault(); toggleFavorite(id); }
    }
  };

  const focusedModule = focused ? LAYOUT_MODULES.find(module => module.id === focused) ?? null : null;
  const focusedSummary = focused ? summaries.get(focused) : undefined;
  const quickActions = state.quickActions.filter(id => actionDefinition(id));
  const title = settings.plannerTitle || 'Planaday';

  return (
    <div className="dp-gm-hub" id="dp-gm-hub" ref={rootRef} onKeyDown={onKeyDown} tabIndex={-1} data-testid="game-menu-hub">
      <header className="dp-gm-hub-head">
        <div>
          <h1 className="dp-gm-hub-title"><Gamepad2 size={22} aria-hidden="true" /> {title}</h1>
          <p className="dp-gm-hub-date">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
        {currentModule && (
          <button type="button" className="dp-btn" data-gm-focus onClick={onResume} data-testid="game-menu-resume">
            Back to {layoutModuleForView(activeView).label}
          </button>
        )}
      </header>

      <div className="dp-gm-hub-body">
        <nav className="dp-gm-sections" aria-label="Menu categories">
          {sections.map(candidate => (
            <button key={candidate.id} type="button" className="dp-gm-section" data-gm-focus data-gm-section={candidate.id}
              aria-current={candidate.id === section?.id ? 'true' : undefined} onClick={() => setSectionId(candidate.id)}>
              {candidate.id === 'favorites' ? <Star size={18} aria-hidden="true" /> : <RegistryIcon name={candidate.icon} size={18} />}
              <span>{candidate.label}</span>
              <span className="dp-gm-count" aria-label={`${candidate.modules.length} modules`}>{candidate.modules.length}</span>
            </button>
          ))}
          {hasCustomTabs && (
            <button type="button" className="dp-gm-section" data-gm-focus data-gm-section="custom_tabs"
              aria-current={sectionId === 'custom_tabs' ? 'true' : undefined} onClick={() => setSectionId('custom_tabs')}>
              <LayoutGrid size={18} aria-hidden="true" />
              <span>Custom tabs</span>
              <span className="dp-gm-count">{shell.customTabs.length}</span>
            </button>
          )}
        </nav>

        <section className="dp-gm-tiles-wrap" aria-label={sectionId === 'custom_tabs' ? 'Custom tabs' : section?.label}>
          {sectionId === 'custom_tabs' ? (
            <CustomTabTiles shell={shell} />
          ) : (
            <ul className="dp-gm-tiles" role="list">
              {(section?.modules ?? []).map(module => {
                const summary = state.showSummaries ? summaries.get(module.id) : undefined;
                const favorite = state.favorites.includes(module.id);
                return (
                  <li key={module.id}>
                    <button type="button" className={`dp-gm-tile${module.id === currentModule ? ' current' : ''}`} data-gm-focus data-gm-tile={module.id}
                      aria-label={state.labels === 'icon' ? `${module.label}${summary ? `, ${summary.text}` : ''}` : undefined}
                      aria-describedby={summary && state.labels !== 'icon' ? `gm-sum-${module.id}` : undefined}
                      onFocus={() => setFocused(module.id)} onMouseEnter={() => setFocused(module.id)} onClick={() => openModule(module.id)}>
                      {state.labels !== 'text' && <span className="dp-gm-tile-icon"><RegistryIcon name={module.icon} size={state.tileSize === 'large' ? 30 : state.tileSize === 'small' ? 20 : 24} /></span>}
                      {state.labels !== 'icon' && <span className="dp-gm-tile-label">{module.label}</span>}
                      {state.showDescriptions && state.labels !== 'icon' && (state.orientation === 'list' || state.tileSize === 'large') && (
                        <span className="dp-gm-tile-purpose">{module.purpose}</span>
                      )}
                      {summary && state.labels !== 'icon' && (
                        <span id={`gm-sum-${module.id}`} className={`dp-gm-tile-summary${summary.attention ? ' attention' : ''}`}>{summary.text}</span>
                      )}
                      {favorite && <Star className="dp-gm-tile-fav" size={14} aria-label="Favorite" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <aside className="dp-gm-details" aria-label="Selected module" aria-live="polite" data-testid="game-menu-details">
          {focusedModule && sectionId !== 'custom_tabs' ? (
            <>
              <div className="dp-gm-details-head">
                <span className="dp-gm-details-icon"><RegistryIcon name={focusedModule.icon} size={28} /></span>
                <div>
                  <h2>{focusedModule.label}</h2>
                  <span className="dp-muted">{layoutCategory(focusedModule.category).label}</span>
                </div>
              </div>
              {state.showDescriptions && <p className="dp-gm-details-purpose">{focusedModule.purpose}</p>}
              {state.showSummaries && focusedSummary && <p className={`dp-gm-details-summary${focusedSummary.attention ? ' attention' : ''}`}>{focusedSummary.text}</p>}
              <div className="dp-gm-details-actions">
                <button type="button" className="dp-btn dp-btn-primary" data-gm-focus onClick={() => openModule(focusedModule.id)}>
                  Open {focusedModule.label}
                </button>
                <button type="button" className="dp-btn" data-gm-focus aria-pressed={state.favorites.includes(focusedModule.id)} onClick={() => toggleFavorite(focusedModule.id)}>
                  <Star size={15} aria-hidden="true" /> {state.favorites.includes(focusedModule.id) ? 'Remove from favorites' : 'Add to favorites'}
                </button>
                {moduleQuickActions(focusedModule.id).map(id => {
                  const action = actionDefinition(id)!;
                  const available = availability(id);
                  return (
                    <button key={id} type="button" className="dp-btn" data-gm-focus disabled={!available.available}
                      title={available.available ? action.description : available.reason} onClick={() => void run(id)}>
                      <RegistryIcon name={action.icon} size={15} /> {action.label}
                    </button>
                  );
                })}
                <button type="button" className="dp-btn dp-btn-ghost" data-gm-focus onClick={() => { window.location.hash = `#settings/module/${focusedModule.id}`; setActiveView('settings'); }}>
                  <Settings2 size={15} aria-hidden="true" /> Layout and settings
                </button>
              </div>
            </>
          ) : (
            <p className="dp-muted">Choose a module to see what it does.</p>
          )}
        </aside>
      </div>

      {quickActions.length > 0 && (
        <footer className="dp-gm-quick" aria-label="Quick actions">
          <span className="dp-gm-quick-title">Quick actions</span>
          <ul className="dp-gm-quick-list" role="list">
            {quickActions.map(id => {
              const action = actionDefinition(id)!;
              const available = availability(id);
              return (
                <li key={id}>
                  <button type="button" className="dp-btn dp-gm-quick-action" data-gm-focus disabled={!available.available}
                    title={available.available ? action.description : available.reason} onClick={() => void run(id)}>
                    <RegistryIcon name={action.icon} size={16} /> {action.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </footer>
      )}
      <p className="dp-gm-hints" aria-hidden="true">
        Arrows move · Enter opens · F favorite · Page Up/Down category · Esc back{state.controller ? ' · Controller: A open, B back, LB/RB category' : ''}
      </p>
    </div>
  );
};

const CustomTabTiles: React.FC<{ shell: ShellModules }> = ({ shell }) => (
  <ul className="dp-gm-tiles" role="list">
    {shell.customTabs.map(tab => (
      <li key={tab.id}>
        <button type="button" className="dp-gm-tile" data-gm-focus data-gm-tile={`custom:${tab.id}`} onClick={() => shell.openCustomTab(tab.id)}>
          <span className="dp-gm-tile-icon" aria-hidden="true">{tab.emoji || '▦'}</span>
          <span className="dp-gm-tile-label">{tab.name}</span>
        </button>
      </li>
    ))}
  </ul>
);
