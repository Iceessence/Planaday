// Prompt 2.4 (UX-24-D1, UX-24-D2): the Settings Center's own panels, and each module's settings page.

import React, { Suspense, useEffect, useRef, useState } from 'react';
import { ChevronRight, Download, Upload } from 'lucide-react';
import { useApp } from '../../../core/AppContext';
import { requestPersistentStorage } from '../../../core/db';
import { PLANADAY_RELEASE } from '../../../core/releaseInfo';
import { LAYOUT_CATEGORIES, LAYOUT_MODULES, searchLayoutModules, type LayoutModuleId } from '../../../core/layout/layoutModules';
import { LAYOUT_SOURCE_LABELS } from '../../../core/layout/layoutPrefs';
import { useLayout } from '../../../core/layout/useLayout';
import type { CenterPanelId, CenterTarget } from '../../../core/registry/settingsCenterCategories';
import { relatedSettingsForModule, settingsForCategory, settingsForModule, type SettingDefinition } from '../../../core/registry/settingsRegistry';
import { actionsForModule } from '../../../core/registry/actionRegistry';
import { SearchInput } from '../../Common/Fields';
import { ListRow, StateMessage, ToggleSwitch } from '../../Common/Mobile';
import { RegistryIcon } from '../../Common/RegistryIcon';
import { SettingList } from './SettingControl';
import { lazyWithPreload } from '../../Common/lazyWithPreload';
import { MODULE_SETTINGS_PANELS } from './modulePanels';
import { EmbeddedSettingsView as SettingsView } from './settingsViewLoader';
import { LayoutProfilesPanel, ModuleCustomizer, ModuleLayoutsPanel, PresentationModesPanel, modeLabel } from './LayoutPanels';
import { LayoutHistoryPanel } from './LayoutHistoryPanel';

const LayoutExplorer = lazyWithPreload(() => import('./LayoutExplorer'));

/** Loads the Layout Explorer's code while the Settings Center is idle. */
export function preloadCenterPanels(): void {
  void LayoutExplorer.preload();
}

const Loading = () => <StateMessage kind="loading" title="Loading…" />;

const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
};

const RegistryCategoryPanel: React.FC<{ category: 'general' | 'accessibility' | 'performance'; target: CenterTarget; intro?: React.ReactNode }> = ({ category, target, intro }) => (
  <section className="dp-card dp-stack" style={{ padding: 14 }}>
    {intro}
    <SettingList settings={settingsForCategory(category)} highlightedId={target.settingId} />
  </section>
);

const DataStoragePanel: React.FC<{ onNavigate: (target: CenterTarget) => void }> = ({ onNavigate }) => {
  const { storageHealth, pushToast } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <section className="dp-card dp-stack" style={{ padding: 14 }} data-testid="data-storage-panel">
      {storageHealth ? (
        <>
          <p style={{ margin: 0 }}>
            This device stores <strong>{formatBytes(storageHealth.usageBytes)}</strong>
            {storageHealth.quotaBytes > 0 ? ` of about ${formatBytes(storageHealth.quotaBytes)} available (${Math.round(storageHealth.percentUsed)}%).` : '.'}
          </p>
          {storageHealth.isNearFull && <p className="dp-banner" role="alert" style={{ margin: 0 }}>Storage is nearly full. Make a backup and remove large attachments or the music cache.</p>}
          <p className="dp-muted" style={{ margin: 0 }}>
            Persistent storage: <strong>{storageHealth.persisted ? 'on — the system will not clear Planaday’s data to save space' : 'off — the system may clear data when space runs low'}</strong>.
          </p>
          {!storageHealth.persisted && (
            <button type="button" className="dp-btn dp-btn-sm" disabled={busy} onClick={() => {
              setBusy(true);
              void requestPersistentStorage().then(granted => pushToast(granted ? 'Persistent storage is on.' : 'The system did not allow persistent storage.', { tone: granted ? 'ok' : 'warn' })).finally(() => setBusy(false));
            }}>Ask to keep data</button>
          )}
        </>
      ) : <StateMessage kind="loading" title="Checking storage…" />}
      <p className="dp-muted" style={{ margin: 0 }}>Records, attachments and settings live in this device’s app storage. Music downloads use the music cache, managed in Music settings.</p>
      <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'module_settings', module: 'music' })}>Music cache</button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'backups' })}>Backups</button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'diagnostics' })}>Storage diagnostics</button>
      </div>
    </section>
  );
};

const ImportExportPanel: React.FC<{ onNavigate: (target: CenterTarget) => void }> = ({ onNavigate }) => (
  <section className="dp-card dp-stack" style={{ padding: 14 }} data-testid="import-export-panel">
    <ListRow leading={<Download size={18} aria-hidden="true" />} title="Records: backup, restore and export" subtitle="Full ZIP or JSON backups, restore with a preview and undo, printing." onOpen={() => onNavigate({ category: 'backups' })} trailing={<ChevronRight size={16} aria-hidden="true" />} />
    <ListRow leading={<Upload size={18} aria-hidden="true" />} title="Layout profiles" subtitle="Export a layout profile to a file, or import one. Profiles hold layout choices only, never records or passwords." onOpen={() => onNavigate({ category: 'layout_profiles' })} trailing={<ChevronRight size={16} aria-hidden="true" />} />
    <ListRow leading={<RegistryIcon name="palette" />} title="Theme packs" subtitle="Import a .dmtheme file or export your theme in Appearance." onOpen={() => onNavigate({ category: 'appearance', settingId: 'appearance.theme' })} trailing={<ChevronRight size={16} aria-hidden="true" />} />
  </section>
);

const AboutPanel: React.FC = () => {
  const { settings } = useApp();
  const layout = useLayout();
  const platform = typeof window !== 'undefined' && 'dayplanaDesktop' in window ? 'Windows' : (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.() === 'android' ? 'Android' : 'Web';
  return (
    <section className="dp-card dp-stack" style={{ padding: 14 }} data-testid="about-panel">
      <dl className="dp-about-list">
        <dt>Version</dt><dd>{PLANADAY_RELEASE.version}{PLANADAY_RELEASE.revision ? ` (${PLANADAY_RELEASE.revision.slice(0, 7)})` : ''}</dd>
        <dt>Platform</dt><dd>{platform}</dd>
        <dt>Layout</dt><dd>{modeLabel(layout.shell.mode)}</dd>
        <dt>Plan</dt><dd>{settings.entitlement?.tier === 'pro' ? 'Pro' : 'Free'}</dd>
        <dt>Storage</dt><dd>On this device{settings.syncServerUrl ? ', synced with your Planaday server' : ''}</dd>
      </dl>
      <p className="dp-muted" style={{ margin: 0 }}>Planaday keeps your data on your devices and your own server. Updates come from the verified update channel (Settings → Software updates).</p>
    </section>
  );
};

// ── Module settings ─────────────────────────────────────────────────────────────────────────────────────────────────

const ModuleSettingsIndex: React.FC<{ onNavigate: (target: CenterTarget) => void }> = ({ onNavigate }) => {
  const [query, setQuery] = useState('');
  const modules = query.trim() ? searchLayoutModules(query) : [...LAYOUT_MODULES];
  return (
    <div className="dp-stack" data-testid="module-settings-index">
      <SearchInput label="Find a module" placeholder="Find a module…" value={query} onChange={setQuery} />
      {LAYOUT_CATEGORIES.map(category => {
        const items = modules.filter(module => module.category === category.id);
        if (!items.length) return null;
        return (
          <section key={category.id} className="dp-stack" style={{ gap: 4 }} aria-label={category.label}>
            <h3 className="dp-center-group-title">{category.label}</h3>
            {items.map(module => {
              const count = settingsForModule(module.id).length;
              return (
                <ListRow key={module.id} leading={<RegistryIcon name={module.icon} />} title={module.label}
                  subtitle={count ? `${count} setting${count === 1 ? '' : 's'} · layout and screen` : 'Layout and screen'}
                  onOpen={() => onNavigate({ category: 'module_settings', module: module.id })} trailing={<ChevronRight size={16} aria-hidden="true" />} />
              );
            })}
          </section>
        );
      })}
    </div>
  );
};

export const ModuleSettingsPage: React.FC<{ module: LayoutModuleId; target: CenterTarget; onNavigate: (target: CenterTarget) => void }> = ({ module, target, onNavigate }) => {
  const definition = LAYOUT_MODULES.find(item => item.id === module)!;
  const { settings, patchSettings } = useApp();
  const layout = useLayout();
  const resolved = layout.resolveSavedModule(module);
  const own = settingsForModule(module);
  const panelIds = [...new Set(own.flatMap(setting => (setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel ? [setting.control.panel.modulePanel] : [])))];
  const hasPanel = (id?: string) => Boolean(id && MODULE_SETTINGS_PANELS[id] && panelIds.includes(id));
  // Values a module panel edits are shown once, in that panel.
  const listed = own.filter(setting => !(setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel) && !hasPanel(setting.inPanel));
  const tabPanels = own.filter((setting): setting is SettingDefinition & { control: { kind: 'panel'; panel: { tab: import('../../../core/settingsCategories').SettingsTabId; anchorId?: string } } } =>
    setting.control.kind === 'panel' && 'tab' in setting.control.panel && setting.category === 'module_settings');
  const elsewhere = own.filter(setting => setting.category !== 'module_settings' && setting.control.kind === 'panel');
  const related = relatedSettingsForModule(module);
  const actions = actionsForModule(module);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const moduleId = definition.moduleId;
  const pageRef = useRef<HTMLDivElement | null>(null);
  // Prompt 2.4.1A1: a link to a setting inside a module panel ("Bar settings" in the Time Suite bar) lands on it. The
  // panel's code loads on demand, so wait for the target to appear (no polling), then bring it into view once.
  const panelTargetId = own.some(setting => setting.id === target.settingId
    && (Boolean(setting.inPanel) || (setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel)))
    ? target.settingId
    : undefined;
  useEffect(() => {
    const page = pageRef.current;
    if (!panelTargetId || !page) return;
    const find = () => page.querySelector<HTMLElement>(`[data-setting-id="${panelTargetId.replace(/["\\]/g, '\\$&')}"]`);
    const land = (element: HTMLElement) => element.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    const now = find();
    if (now) { land(now); return; }
    const observer = new MutationObserver(() => {
      const element = find();
      if (!element) return;
      observer.disconnect();
      land(element);
    });
    observer.observe(page, { childList: true, subtree: true });
    const stop = window.setTimeout(() => observer.disconnect(), 5000);
    return () => { observer.disconnect(); window.clearTimeout(stop); };
  }, [panelTargetId]);

  return (
    <div className="dp-stack" data-testid="module-settings-page" data-module={module} ref={pageRef}>
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <div className="dp-row" style={{ gap: 10, alignItems: 'center' }}>
          <RegistryIcon name={definition.icon} size={24} />
          <p className="dp-muted" style={{ margin: 0 }}>{definition.purpose}</p>
        </div>
        <ListRow title="Layout" subtitle={`${modeLabel(resolved.mode)} · ${LAYOUT_SOURCE_LABELS[resolved.source]}`}
          onOpen={() => onNavigate({ category: 'module_customization', module })} trailing={<ChevronRight size={16} aria-hidden="true" />} />
        <ListRow title="Compare this module’s layouts" subtitle="See how each layout presents it, and try one." onOpen={() => onNavigate({ category: 'layout_explorer', module })} trailing={<ChevronRight size={16} aria-hidden="true" />} />
        <button type="button" className="dp-btn dp-btn-sm" aria-expanded={customizeOpen} onClick={() => setCustomizeOpen(open => !open)}>
          {customizeOpen ? 'Close screen customization' : 'Customize what this screen shows'}
        </button>
        {customizeOpen && <ModuleCustomizer module={module} mode={resolved.mode} />}
        {moduleId && (
          <ToggleSwitch checked={settings.enabledModules[moduleId] !== false} label={`Use ${definition.label}`}
            onChange={on => void patchSettings({ enabledModules: { ...settings.enabledModules, [moduleId]: on } })} />
        )}
      </section>

      {listed.length > 0 && (
        <section className="dp-card dp-stack" style={{ padding: 14 }} aria-label={`${definition.label} settings`}>
          <h3 style={{ margin: 0 }}>Settings</h3>
          <SettingList settings={listed} highlightedId={target.settingId} showScope />
        </section>
      )}

      {panelIds.filter(id => MODULE_SETTINGS_PANELS[id]).map(id => {
        const Panel = MODULE_SETTINGS_PANELS[id];
        const highlighted = own.some(setting => setting.id === target.settingId && (setting.inPanel === id || (setting.control.kind === 'panel' && 'modulePanel' in setting.control.panel && setting.control.panel.modulePanel === id)));
        return (
          <section key={id} className={`dp-card dp-stack${highlighted ? ' dp-setting-row highlighted' : ''}`} style={{ padding: 14 }} data-module-panel={id}>
            <Suspense fallback={<Loading />}><Panel /></Suspense>
          </section>
        );
      })}

      {tabPanels.map(setting => (
        <section key={setting.id} className="dp-card dp-stack" style={{ padding: 14 }} aria-label={setting.label}>
          <h3 style={{ margin: 0 }}>{setting.label}</h3>
          <Suspense fallback={<Loading />}><SettingsView embedded={{ tab: setting.control.panel.tab, ...(setting.control.panel.anchorId ? { anchorId: setting.control.panel.anchorId } : {}) }} /></Suspense>
        </section>
      ))}

      {(elsewhere.length > 0 || related.length > 0) && (
        <section className="dp-card dp-stack" style={{ padding: 14 }}>
          <h3 style={{ margin: 0 }}>Related settings</h3>
          {related.length > 0 && <SettingList settings={related} highlightedId={target.settingId} showScope />}
          {elsewhere.map(setting => (
            <ListRow key={setting.id} title={setting.label} subtitle={setting.description} onOpen={() => onNavigate({ category: setting.category, settingId: setting.id })} trailing={<ChevronRight size={16} aria-hidden="true" />} />
          ))}
        </section>
      )}

      {actions.length > 0 && (
        <section className="dp-card dp-stack" style={{ padding: 14 }}>
          <h3 style={{ margin: 0 }}>Actions</h3>
          <p className="dp-muted" style={{ margin: 0 }}>These can be placed on Game Menu tiles, Computer toolbars and the module’s own buttons: {actions.map(action => action.label).join(', ')}.</p>
        </section>
      )}

      {listed.length === 0 && panelIds.length === 0 && tabPanels.length === 0 && (
        <p className="dp-muted" style={{ margin: 0 }}>{definition.label} has no preferences of its own yet; its layout and screen are set above.</p>
      )}
    </div>
  );
};

export const CenterPanel: React.FC<{ panel: CenterPanelId; target: CenterTarget; onNavigate: (target: CenterTarget) => void }> = ({ panel, target, onNavigate }) => {
  switch (panel) {
    case 'general': return <RegistryCategoryPanel category="general" target={target} />;
    case 'accessibility': return (
      <RegistryCategoryPanel category="accessibility" target={target} intro={<p className="dp-muted" style={{ margin: 0 }}>Planaday also follows your system’s text size and reduced-motion settings.</p>} />
    );
    case 'performance': return (
      <RegistryCategoryPanel category="performance" target={target} intro={<p className="dp-muted" style={{ margin: 0 }}>Reduce motion (in Accessibility) also makes Planaday lighter on slow devices.</p>} />
    );
    case 'presentation_modes': return <PresentationModesPanel onNavigate={onNavigate} settingId={target.settingId} />;
    case 'layout_explorer': return <Suspense fallback={<Loading />}><LayoutExplorer initialModule={target.module} onNavigate={onNavigate} /></Suspense>;
    case 'layout_profiles': return <LayoutProfilesPanel />;
    case 'layout_history': return <LayoutHistoryPanel />;
    case 'module_layouts': return <ModuleLayoutsPanel target={target} onNavigate={onNavigate} />;
    case 'module_settings': return target.module
      ? <ModuleSettingsPage key={target.module} module={target.module} target={target} onNavigate={onNavigate} />
      : <ModuleSettingsIndex onNavigate={onNavigate} />;
    case 'data_storage': return <DataStoragePanel onNavigate={onNavigate} />;
    case 'import_export': return <ImportExportPanel onNavigate={onNavigate} />;
    case 'about': return <AboutPanel />;
  }
};
