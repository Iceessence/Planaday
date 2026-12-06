// Prompt 2.4 (UX-24-D1–D6): the Settings Center, the one place Planaday is configured.
//
// Phone: a searchable category list, then a detail page with Back. Computer, Advanced and Simple: categories beside
// the detail pane. Game Menu: category tiles, then the detail page. Search covers categories, every registered
// setting, every module's settings page, each module's layout and each screen element a user can show or hide; a
// result opens the exact place and highlights the setting.

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useBackHandler } from '../../../core/backNavigation';
import { LAYOUT_MODULES, searchLayoutModules, type LayoutModuleDefinition } from '../../../core/layout/layoutModules';
import { usePresentationHere } from '../../../core/layout/modulePresentation';
import {
  CENTER_CATEGORIES, CENTER_GROUPS, CENTER_RECOVERY_LINKS, centerCategory, parseCenterHash, resolveCenterTarget, searchCenterCategories,
  buildCenterHash, type CenterCategory, type CenterSource, type CenterTarget,
} from '../../../core/registry/settingsCenterCategories';
import { searchSettings, SETTING_SCOPE_LABELS, type SettingDefinition } from '../../../core/registry/settingsRegistry';
import { MODULE_SURFACES, type SurfaceElement } from '../../../core/registry/moduleSurfaces';
import { SearchInput } from '../../Common/Fields';
import { ListRow, StateMessage } from '../../Common/Mobile';
import { RegistryIcon } from '../../Common/RegistryIcon';
import { runWhenIdle } from '../../Common/lazyWithPreload';
import { PENDING_SETTINGS_KEY, SETTINGS_TARGET_EVENT } from './settingsNavigation';
import { CenterPanel, preloadCenterPanels } from './CenterPanels';
import { EmbeddedSettingsView as SettingsView } from './settingsViewLoader';

// The established Settings content is part of the start-up bundle, so loading it here costs nothing and lets the first
// page render without React's fallback delay.
void SettingsView.preload();

type SearchResult =
  | { kind: 'category'; key: string; category: CenterCategory }
  | { kind: 'setting'; key: string; setting: SettingDefinition }
  | { kind: 'module'; key: string; module: LayoutModuleDefinition }
  | { kind: 'layout'; key: string; module: LayoutModuleDefinition }
  | { kind: 'element'; key: string; element: SurfaceElement };

const moduleLabel = (id: string) => LAYOUT_MODULES.find(module => module.id === id)?.label ?? id;

function resultTarget(result: SearchResult): CenterTarget {
  switch (result.kind) {
    case 'category': return { category: result.category.id };
    case 'setting': return {
      category: result.setting.category,
      ...(result.setting.category === 'module_settings' && result.setting.module !== 'app' ? { module: result.setting.module } : {}),
      settingId: result.setting.id,
    };
    case 'module': return { category: 'module_settings', module: result.module.id };
    case 'layout': return { category: 'module_customization', module: result.module.id };
    case 'element': return { category: 'module_customization', module: result.element.module };
  }
}

export function searchSettingsCenter(query: string): SearchResult[] {
  const q = query.trim();
  if (!q) return [];
  const words = q.toLowerCase().split(/\s+/);
  const results: SearchResult[] = [];
  for (const category of searchCenterCategories(q)) results.push({ kind: 'category', key: `c:${category.id}`, category });
  for (const module of searchLayoutModules(q).slice(0, 8)) {
    results.push({ kind: 'module', key: `m:${module.id}`, module });
    results.push({ kind: 'layout', key: `l:${module.id}`, module });
  }
  for (const hit of searchSettings(q, moduleLabel).slice(0, 40)) results.push({ kind: 'setting', key: `s:${hit.setting.id}`, setting: hit.setting });
  for (const element of MODULE_SURFACES) {
    const hay = `${element.label} ${element.description} ${moduleLabel(element.module)} show hide visibility button section`.toLowerCase();
    if (words.every(word => hay.includes(word))) results.push({ kind: 'element', key: `e:${element.id}`, element });
  }
  return results;
}

/** Prompt 2.4.1: a setting result names its module, category, description and where its value applies. */
export function settingResultSubtitle(setting: SettingDefinition): string {
  const where = setting.module === 'app' ? centerCategory(setting.category).title : `${moduleLabel(setting.module)} · ${centerCategory(setting.category).title}`;
  return `${where} · ${setting.description} · Applies to: ${SETTING_SCOPE_LABELS[setting.scope].toLowerCase()}`;
}

const ResultRow: React.FC<{ result: SearchResult; onOpen: (target: CenterTarget) => void }> = ({ result, onOpen }) => {
  const open = () => onOpen(resultTarget(result));
  switch (result.kind) {
    case 'category':
      return <ListRow leading={<RegistryIcon name={result.category.icon} />} title={result.category.title} subtitle={`Category · ${result.category.description}`} onOpen={open} trailing={<ChevronRight size={16} aria-hidden="true" />} />;
    case 'setting':
      return <ListRow title={result.setting.label} subtitle={settingResultSubtitle(result.setting)} onOpen={open} trailing={<ChevronRight size={16} aria-hidden="true" />} />;
    case 'module':
      return <ListRow leading={<RegistryIcon name={result.module.icon} />} title={`${result.module.label} settings`} subtitle={`Module settings · ${result.module.purpose}`} onOpen={open} trailing={<ChevronRight size={16} aria-hidden="true" />} />;
    case 'layout':
      return <ListRow leading={<RegistryIcon name="layers" />} title={`Layout and screen of ${result.module.label}`} subtitle="Module layouts & customization · choose its layout, sections and buttons" onOpen={open} trailing={<ChevronRight size={16} aria-hidden="true" />} />;
    case 'element':
      return <ListRow leading={<RegistryIcon name="sliders" />} title={`Show or hide “${result.element.label}”`} subtitle={`${moduleLabel(result.element.module)} · Module layouts & customization`} onOpen={open} trailing={<ChevronRight size={16} aria-hidden="true" />} />;
  }
};

const SourceContent: React.FC<{ source: CenterSource; target: CenterTarget; multiple: boolean; onNavigate: (target: CenterTarget) => void }> = ({ source, target, multiple, onNavigate }) => {
  if (source.kind === 'panel') return <CenterPanel panel={source.panel} target={target} onNavigate={onNavigate} />;
  return (
    <section className="dp-center-source" aria-label={source.title}>
      {multiple && source.title && <h3 className="dp-center-source-title">{source.title}</h3>}
      <Suspense fallback={<StateMessage kind="loading" title="Loading settings…" />}>
        <SettingsView embedded={{ tab: source.tab, ...(source.anchorId ? { anchorId: source.anchorId } : {}) }} />
      </Suspense>
    </section>
  );
};

export const CategoryDetail: React.FC<{ target: CenterTarget; onNavigate: (target: CenterTarget) => void }> = ({ target, onNavigate }) => {
  const category = centerCategory(target.category ?? 'general');
  return (
    <div className="dp-center-detail dp-stack" data-testid="settings-center-detail" data-category={category.id}>
      {category.sources.map((source, index) => (
        <SourceContent key={`${category.id}-${index}`} source={source} target={target} multiple={category.sources.length > 1} onNavigate={onNavigate} />
      ))}
    </div>
  );
};

function initialTarget(): CenterTarget | null {
  if (typeof window === 'undefined') return null;
  try {
    const pending = window.sessionStorage?.getItem(PENDING_SETTINGS_KEY);
    if (pending) {
      window.sessionStorage.removeItem(PENDING_SETTINGS_KEY);
      const resolved = resolveCenterTarget(pending);
      if (resolved?.category) return resolved;
    }
  } catch { /* session storage is optional */ }
  const parsed = parseCenterHash(window.location.hash);
  return parsed.target?.category ? parsed.target : null;
}

export const SettingsCenter: React.FC = () => {
  const presentation = usePresentationHere();
  const narrow = presentation === 'phone';
  const tiles = presentation === 'game_menu';
  const [target, setTarget] = useState<CenterTarget | null>(() => initialTarget() ?? (narrow || tiles ? null : { category: 'general' }));
  const [query, setQuery] = useState('');
  const detailRef = useRef<HTMLDivElement | null>(null);

  // The Layout Explorer is a separate chunk: fetch it while the Settings Center is idle so its page opens at once.
  useEffect(() => runWhenIdle(preloadCenterPanels), []);

  const setHash = useCallback((next: CenterTarget | null) => {
    if (typeof window === 'undefined') return;
    const hash = buildCenterHash(next);
    try { if (window.location.hash !== hash) window.history?.replaceState?.(null, '', hash); } catch { /* opaque origins */ }
  }, []);

  const navigate = useCallback((next: CenterTarget | null) => {
    setTarget(next);
    setHash(next);
    setQuery('');
    window.requestAnimationFrame?.(() => detailRef.current?.focus?.({ preventScroll: true }));
  }, [setHash]);

  useEffect(() => {
    const onRequest = (event: Event) => {
      const resolved = resolveCenterTarget((event as CustomEvent<string>).detail);
      if (resolved) {
        try { window.sessionStorage?.removeItem(PENDING_SETTINGS_KEY); } catch { /* optional */ }
        navigate(resolved.category ? resolved : null);
      }
    };
    const onHash = () => {
      const parsed = parseCenterHash(window.location.hash);
      if (parsed.isSettings) setTarget(parsed.target?.category ? parsed.target : (narrow || tiles ? null : { category: 'general' }));
    };
    window.addEventListener(SETTINGS_TARGET_EVENT, onRequest);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener(SETTINGS_TARGET_EVENT, onRequest);
      window.removeEventListener('hashchange', onHash);
    };
  }, [narrow, navigate, tiles]);

  const stacked = narrow || tiles;
  const inModulePage = target?.category === 'module_settings' && Boolean(target.module);
  useBackHandler(stacked && target !== null, 'detail', () => {
    if (!stacked || !target) return false;
    // A module page goes back to the module list, then to the categories.
    navigate(inModulePage ? { category: 'module_settings' } : null);
    return true;
  });

  const results = useMemo(() => searchSettingsCenter(query), [query]);
  const activeCategory = target?.category ? centerCategory(target.category) : null;
  const title = inModulePage ? `${moduleLabel(target!.module!)} settings` : activeCategory?.title ?? 'Settings';

  const searchBox = (
    <SearchInput label="Search all settings" placeholder="Search settings, modules, layouts…" value={query} onChange={setQuery} />
  );

  const searchResults = query.trim() ? (
    <div className="dp-center-results dp-stack" role="region" aria-label="Settings search results" data-testid="settings-center-results">
      {results.length === 0
        ? <StateMessage kind="empty" title="Nothing matches" detail="Try another word, such as backup, alarm or layout." />
        : results.slice(0, 60).map(result => <ResultRow key={result.key} result={result} onOpen={navigate} />)}
    </div>
  ) : null;

  // Prompt 2.4.1: recovery and essentials, always shown at the root of every presentation (see CENTER_RECOVERY_LINKS).
  const recovery = (
    <nav className="dp-center-recovery" aria-label="Recovery and essentials" data-testid="settings-recovery">
      <span className="dp-center-recovery-title">Always here</span>
      {CENTER_RECOVERY_LINKS.map(link => (
        <button key={link.id} type="button" className="dp-btn dp-btn-sm" data-recovery={link.id} onClick={() => navigate({ category: link.category })}>
          {link.label}
        </button>
      ))}
    </nav>
  );

  const categoryList = (
    <nav className="dp-center-nav" aria-label="Settings categories" data-testid="settings-center-nav">
      {CENTER_GROUPS.map(group => (
        <div key={group.id} className="dp-center-group">
          <h3 className="dp-center-group-title">{group.title}</h3>
          {tiles ? (
            <div className="dp-center-tiles">
              {CENTER_CATEGORIES.filter(category => category.group === group.id).map(category => (
                <button key={category.id} type="button" className="dp-center-tile" onClick={() => navigate({ category: category.id })} data-category={category.id}>
                  <RegistryIcon name={category.icon} size={26} />
                  <span className="dp-center-tile-title">{category.title}</span>
                </button>
              ))}
            </div>
          ) : CENTER_CATEGORIES.filter(category => category.group === group.id).map(category => (
            <ListRow key={category.id} leading={<RegistryIcon name={category.icon} />} title={category.title}
              subtitle={narrow ? category.description : undefined} active={!narrow && target?.category === category.id}
              onOpen={() => navigate({ category: category.id })} openLabel={category.title}
              trailing={narrow ? <ChevronRight size={16} aria-hidden="true" /> : undefined} />
          ))}
        </div>
      ))}
    </nav>
  );

  const detail = target?.category ? (
    <div ref={detailRef} tabIndex={-1} className="dp-center-pane" aria-labelledby="dp-center-title">
      <header className="dp-center-header">
        {stacked && (
          <button type="button" className="dp-btn dp-btn-ghost dp-center-back" onClick={() => navigate(inModulePage ? { category: 'module_settings' } : null)}>
            <ArrowLeft size={18} aria-hidden="true" /> {inModulePage ? 'Modules' : 'Settings'}
          </button>
        )}
        <h2 id="dp-center-title">{title}</h2>
        {!inModulePage && activeCategory && <p className="dp-muted">{activeCategory.description}</p>}
      </header>
      <CategoryDetail target={target} onNavigate={navigate} />
    </div>
  ) : null;

  if (stacked) {
    return (
      <div className={`dp-settings-center ${tiles ? 'tiles' : 'stacked'}`} data-testid="settings-center" data-presentation={presentation}>
        {target?.category ? detail : (
          <div className="dp-stack" data-testid="settings-center-root">
            <header className="dp-center-header"><h2>Settings</h2><p className="dp-muted">Everything you can set up in Planaday, in one place.</p></header>
            {searchBox}
            {recovery}
            {searchResults ?? categoryList}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="dp-settings-center split" data-testid="settings-center" data-presentation={presentation}>
      <aside className="dp-center-sidebar">
        <h2 className="dp-center-sidebar-title">Settings</h2>
        {searchBox}
        {recovery}
        {searchResults ?? categoryList}
      </aside>
      {detail ?? <StateMessage kind="empty" title="Choose a category" />}
    </div>
  );
};

export default SettingsCenter;
