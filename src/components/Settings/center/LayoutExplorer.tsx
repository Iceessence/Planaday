// Prompt 2.4 (UX-24-L1–L15): the Layout Explorer.
//
// One place to understand, compare, preview, try and apply layouts:
//   Overview   all seven layouts, with what each is for, how it works, its strengths and tradeoffs, and whether it is
//              available yet (Minimalist and Custom are planned and say so);
//   Compare    two or more layouts side by side (stacked on phones): the whole app, one module across layouts, the
//              current layout against another, the default against your customization, or several modules in one
//              layout, with filters, "Show differences only" and live previews at real device sizes;
//   Matrix     every module in every layout, from the presentation registry;
//   Find a feature  (Prompt 2.4.1A4, Checkpoint P) every registered feature in every layout: whether it exists, where,
//              shown by default, can be switched on or moved, platforms and parts, from the feature registry
//              (featureAccess.ts; loaded on demand);
//   Ask        offline search by capability ("Which Music layout has a visible queue?").
// The descriptions come from the presentation registry (src/core/registry/presentationRegistry.ts), which tests check
// against the registered actions, widgets and module screens. Live previews run on sample data in a sealed frame
// (previewSandbox.ts). Applying always shows exactly what will change first; trying a layout is never saved.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Play, Search, SlidersHorizontal, X } from 'lucide-react';
import { useApp } from '../../../core/AppContext';
import { LAYOUT_CATEGORIES, LAYOUT_MODULES, layoutModule, type LayoutCategoryId, type LayoutModuleId } from '../../../core/layout/layoutModules';
import { type LayoutChangePlan, type ModuleCustomization } from '../../../core/layout/layoutPrefs';
import { removeLayoutPreviewStorage, type PreviewTheme } from '../../../core/layout/previewSandbox';
import { useLayout } from '../../../core/layout/useLayout';
import { PRESENTATION_MODES, presentationModeDefinition, type PresentationModeId } from '../../../core/presentationMode';
import { elementPlacement, isElementVisible, surfaceForModule } from '../../../core/registry/moduleSurfaces';
import {
  ASPECTS, COMPARISON_GROUPS, comparedModules, comparisonEntry, differingAspects, MODE_PROFILES, searchComparisons,
  type AspectId, type ComparisonGroup, type ImplementationStatus,
} from '../../../core/registry/presentationRegistry';
import type { CenterTarget } from '../../../core/registry/settingsCenterCategories';
import { PLACEMENTS, SETTINGS_EXPOSURES } from '../../../core/layout/layoutPrefs';
import { SearchInput, SelectInput, TextInput } from '../../Common/Fields';
import { StateMessage, ToggleSwitch } from '../../Common/Mobile';
import { RegistryIcon } from '../../Common/RegistryIcon';
import { modeLabel, Recommendations } from './LayoutPanels';
import { LayoutPreviewFrame, PREVIEW_DEVICES, type PreviewDeviceId, type PreviewSpec } from './LayoutPreviewFrame';

type ExplorerTab = 'overview' | 'compare' | 'matrix' | 'features' | 'ask';

// Prompt 2.4.1A4 (Checkpoint P): loaded when the tab opens, because it reads the feature registry.
const LayoutFeatureFinder = React.lazy(() => import('./LayoutFeatureFinder'));
type CompareKind = 'app' | 'module' | 'current' | 'custom' | 'modules';

const TABS: readonly { id: ExplorerTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'compare', label: 'Compare' },
  { id: 'matrix', label: 'Module matrix' },
  { id: 'features', label: 'Find a feature' },
  { id: 'ask', label: 'Ask' },
];

const COMPARE_KINDS: readonly { id: CompareKind; label: string }[] = [
  { id: 'app', label: 'Whole app' },
  { id: 'module', label: 'One module' },
  { id: 'current', label: 'Current vs another' },
  { id: 'custom', label: 'Default vs customized' },
  { id: 'modules', label: 'Modules in one layout' },
];

const EXAMPLE_QUESTIONS = [
  'Which Music layout has a visible queue?',
  'Which Notes layout uses multiple panes?',
  'Which layout minimizes settings clutter?',
  'Which Chores layout emphasizes rooms?',
  'Which layout supports controller navigation?',
];

const STATUS_TEXT: Record<ImplementationStatus, string> = {
  delivered: 'Available',
  delivered_frame: 'Available (frame)',
  hidden_in_simple: 'Off in Simple',
  planned: 'Planned',
};

const deliveredModes = PRESENTATION_MODES.filter(mode => mode.status === 'delivered').map(mode => mode.id);
const isDelivered = (mode: PresentationModeId) => presentationModeDefinition(mode).status === 'delivered';

function defaultDevice(): PreviewDeviceId {
  const width = typeof window === 'undefined' ? 1280 : window.innerWidth;
  if (width <= 380) return 'small_phone';
  if (width < 700) return 'large_phone';
  if (width < 1100) return 'tablet';
  return width < 1800 ? 'desktop' : 'wide';
}

const StatusBadge: React.FC<{ status: ImplementationStatus }> = ({ status }) => (
  <span className={`dp-lx-status dp-lx-status-${status}`}>{STATUS_TEXT[status]}</span>
);

/** Chips to pick several modes. */
const ModeChips: React.FC<{ value: PresentationModeId[]; onChange: (next: PresentationModeId[]) => void; label: string; max?: number }> = ({ value, onChange, label, max = 4 }) => (
  <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }} role="group" aria-label={label}>
    {PRESENTATION_MODES.map(mode => {
      const on = value.includes(mode.id);
      return (
        <button key={mode.id} type="button" className={`dp-chip${on ? ' active' : ''}`} aria-pressed={on}
          disabled={!on && value.length >= max}
          onClick={() => onChange(on ? value.filter(id => id !== mode.id) : [...value, mode.id])}>
          {mode.label}{mode.status === 'delivered' ? '' : ' (planned)'}
        </button>
      );
    })}
  </div>
);

const moduleOptions = () => [...comparedModules()].sort((x, y) => x.label.localeCompare(y.label)).map(module => ({ value: module.id, label: module.label }));

/** Filters shared by Compare and the matrix details. */
const Filters: React.FC<{ groups: ComparisonGroup[]; onGroups: (next: ComparisonGroup[]) => void; diffOnly?: boolean; onDiffOnly?: (on: boolean) => void }> = ({ groups, onGroups, diffOnly, onDiffOnly }) => (
  <div className="dp-stack" style={{ gap: 6 }}>
    <details className="dp-lx-filters">
      <summary>Compare by: {groups.length === 0 ? 'everything' : COMPARISON_GROUPS.filter(group => groups.includes(group.id)).map(group => group.label.toLowerCase()).join(', ')}</summary>
    <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }} role="group" aria-label="Compare by">
      <button type="button" className={`dp-chip${groups.length === 0 ? ' active' : ''}`} aria-pressed={groups.length === 0} onClick={() => onGroups([])}>Everything</button>
      {COMPARISON_GROUPS.map(group => {
        const on = groups.includes(group.id);
        return (
          <button key={group.id} type="button" className={`dp-chip${on ? ' active' : ''}`} aria-pressed={on}
            onClick={() => onGroups(on ? groups.filter(id => id !== group.id) : [...groups, group.id])}>{group.label}</button>
        );
      })}
    </div>
    </details>
    {onDiffOnly && <ToggleSwitch checked={Boolean(diffOnly)} label="Show differences only" onChange={onDiffOnly} />}
  </div>
);

const aspectsFor = (groups: ComparisonGroup[]) => ASPECTS.filter(aspect => groups.length === 0 || aspect.id === 'status' || aspect.groups.some(group => groups.includes(group)));

// ── Applying ───────────────────────────────────────────────────────────────────────────────────────────────────────

type ApplyScope = 'global-preserve' | 'global-reset' | 'module' | 'modules' | 'profile';

const ApplyPanel: React.FC<{
  mode: PresentationModeId;
  module?: LayoutModuleId;
  onClose: () => void;
  onNavigate: (target: CenterTarget) => void;
}> = ({ mode, module, onClose, onNavigate }) => {
  const layout = useLayout();
  const ownCount = LAYOUT_MODULES.filter(item => !layout.inherits(item.id)).length;
  const [scope, setScope] = useState<ApplyScope>(module ? 'module' : 'global-preserve');
  const [chosen, setChosen] = useState<LayoutModuleId[]>(module ? [module] : []);
  const [profileName, setProfileName] = useState(`${modeLabel(mode)} layout`);
  const [done, setDone] = useState('');
  const [restorePlan, setRestorePlan] = useState<LayoutChangePlan | null>(null);
  const [failure, setError] = useState('');
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);

  const planned = useMemo<{ plan: LayoutChangePlan | null; error: string }>(() => {
    try {
      if (scope === 'global-preserve' || scope === 'profile') return { plan: layout.plan({ scope: 'global-preserve', mode }), error: '' };
      if (scope === 'global-reset') return { plan: layout.plan({ scope: 'global-reset', mode }), error: '' };
      if (scope === 'module' && module) return { plan: layout.plan({ scope: 'module', module, mode }), error: '' };
      if (scope === 'modules' && chosen.length) return { plan: layout.plan({ scope: 'modules', modules: chosen, mode }), error: '' };
      return { plan: null, error: '' };
    } catch (problem) {
      return { plan: null, error: problem instanceof Error ? problem.message : String(problem) };
    }
  }, [chosen, layout, mode, module, scope]);
  const plan = planned.plan;
  const error = failure || planned.error;

  const names = (ids: readonly LayoutModuleId[]) => ids.map(id => layoutModule(id).label);
  const apply = async () => {
    if (!plan) return;
    setError('');
    try {
      if (scope === 'profile') {
        const profile = await layout.saveProfileFromPlan(plan, profileName.trim());
        setDone(`Saved as the layout profile “${profile.name}”. Nothing changed now; apply it from Layout profiles whenever you like.`);
      } else {
        await layout.commit(plan);
        setDone(`${plan.summary.replace(/\.$/, '')}. Saved.`);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The layout could not be saved.');
    }
  };

  return (
    <section className="dp-card dp-stack dp-lx-apply" ref={ref} tabIndex={-1} aria-label={`Apply ${modeLabel(mode)}`} data-testid="layout-apply-panel">
      <div className="dp-between">
        <h3 style={{ margin: 0 }}>Use {modeLabel(mode)}{module ? ` · ${layoutModule(module).label}` : ''}</h3>
        <button type="button" className="dp-icon-btn" aria-label="Close" onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
      {!done && (
        <>
          <fieldset className="dp-stack dp-lx-scopes" style={{ gap: 6 }}>
            <legend>Where</legend>
            <label><input type="radio" name="lx-scope" checked={scope === 'global-preserve'} onChange={() => setScope('global-preserve')} /> The whole app; {ownCount ? `the ${ownCount} module${ownCount === 1 ? ' that has its' : 's that have their'} own layout keep${ownCount === 1 ? 's' : ''} it` : 'no module has its own layout'}</label>
            <label><input type="radio" name="lx-scope" checked={scope === 'global-reset'} onChange={() => setScope('global-reset')} /> The whole app and every module{ownCount ? ` (removes ${ownCount} module layout${ownCount === 1 ? '' : 's'})` : ''}</label>
            {module && <label><input type="radio" name="lx-scope" checked={scope === 'module'} onChange={() => setScope('module')} /> Only {layoutModule(module).label}</label>}
            <label><input type="radio" name="lx-scope" checked={scope === 'modules'} onChange={() => setScope('modules')} /> Modules I choose</label>
            <label><input type="radio" name="lx-scope" checked={scope === 'profile'} onChange={() => setScope('profile')} /> Save it as a layout profile without changing anything now</label>
          </fieldset>
          {scope === 'modules' && (
            <div className="dp-stack" style={{ gap: 6 }}>
              <SelectInput label="Add a module" value="" onChange={value => value && setChosen(list => list.includes(value as LayoutModuleId) ? list : [...list, value as LayoutModuleId])}
                options={[{ value: '', label: 'Choose a module…', disabled: true }, ...moduleOptions()]} />
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {chosen.map(id => (
                  <button key={id} type="button" className="dp-chip active" aria-label={`Remove ${layoutModule(id).label}`} onClick={() => setChosen(list => list.filter(item => item !== id))}>
                    {layoutModule(id).label} <X size={12} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
          {scope === 'profile' && <TextInput label="Profile name" value={profileName} onChange={setProfileName} />}
          <div className="dp-lx-plan" role="status" aria-live="polite" data-testid="layout-apply-plan">
            {plan ? (
              <>
                <strong>What changes</strong>
                <p style={{ margin: 0 }}>{scope === 'profile' ? 'A new layout profile is saved with this layout. Your current layout stays as it is.' : plan.summary}</p>
                {scope !== 'profile' && (
                  <p className="dp-muted" style={{ margin: 0 }}>
                    {plan.affected.length === 0 ? 'No module’s layout changes.' : `${plan.affected.length} module${plan.affected.length === 1 ? ' changes' : 's change'} layout${plan.affected.length <= 10 ? `: ${names(plan.affected).join(', ')}` : ''}.`}
                    {plan.removedOverrides.length > 0 && ` ${names(plan.removedOverrides).join(', ')} stop using their own layout.`}
                  </p>
                )}
                <p className="dp-muted" style={{ margin: 0, fontSize: '0.8rem' }}>Only layouts change. Records, settings and connections stay as they are. You can restore the previous layout afterwards.</p>
              </>
            ) : <span className="dp-muted">Choose at least one module.</span>}
          </div>
          {error && <p role="alert" className="dp-banner danger" style={{ margin: 0 }}>{error}</p>}
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="dp-btn dp-btn-primary" disabled={!plan || (scope === 'profile' && !profileName.trim())} onClick={() => void apply()} data-testid="layout-apply-confirm">
              {scope === 'profile' ? 'Save profile' : 'Apply'}
            </button>
            <button type="button" className="dp-btn dp-btn-ghost" onClick={onClose}>Cancel</button>
          </div>
        </>
      )}
      {done && (
        <div className="dp-stack" style={{ gap: 8 }} role="status">
          <p style={{ margin: 0 }} data-testid="layout-apply-done">{done}</p>
          {restorePlan && (
            <div className="dp-lx-plan">
              <strong>Restore the previous layout?</strong> {restorePlan.summary}
            </div>
          )}
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {module && <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'module_customization', module })}><SlidersHorizontal size={14} aria-hidden="true" /> Continue customizing {layoutModule(module).label}</button>}
            {!module && <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'module_customization' })}><SlidersHorizontal size={14} aria-hidden="true" /> Continue customizing modules</button>}
            {scope === 'profile' && <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'layout_profiles' })}>Layout profiles</button>}
            {scope !== 'profile' && layout.context.restorePoint && !restorePlan && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setRestorePlan(layout.planRestore())}>Restore previous layout…</button>
            )}
            {restorePlan && (
              <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void layout.commit(restorePlan).then(() => { setRestorePlan(null); setDone('The previous layout is back.'); })}>Restore</button>
            )}
            <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={onClose}>Done</button>
          </div>
        </div>
      )}
    </section>
  );
};

// ── Overview ───────────────────────────────────────────────────────────────────────────────────────────────────────

const Overview: React.FC<{
  module: LayoutModuleId;
  onCompare: (mode: PresentationModeId) => void;
  onTry: (mode: PresentationModeId) => void;
  onApply: (mode: PresentationModeId) => void;
}> = ({ module, onCompare, onTry, onApply }) => {
  const layout = useLayout();
  return (
    <div className="dp-stack">
      <div className="dp-lx-modes" role="list" aria-label="Layouts">
        {PRESENTATION_MODES.map(mode => {
          const profile = MODE_PROFILES[mode.id];
          const delivered = mode.status === 'delivered';
          const current = layout.savedShell.mode === mode.id;
          return (
            <article key={mode.id} role="listitem" className={`dp-card dp-stack dp-lx-mode${delivered ? '' : ' planned'}${current ? ' current' : ''}`} data-mode={mode.id} aria-labelledby={`lx-mode-${mode.id}`}>
              <div className="dp-between" style={{ gap: 8 }}>
                <h3 id={`lx-mode-${mode.id}`} style={{ margin: 0 }}>{mode.label}</h3>
                {current ? <span className="dp-lx-status dp-lx-status-current">In use</span>
                  : <span className={`dp-lx-status dp-lx-status-${delivered ? 'delivered' : 'planned'}`}>{delivered ? 'Available' : `Planned for ${profile.plannedFor ?? 'a later update'}`}</span>}
              </div>
              <p style={{ margin: 0 }}>{profile.purpose}</p>
              <p className="dp-muted" style={{ margin: 0 }}>{profile.philosophy}</p>
              <dl className="dp-lx-facts">
                <dt>Navigation</dt><dd>{profile.navigation}</dd>
                <dt>Density</dt><dd>{profile.density}</dd>
                <dt>Best on</dt><dd>{profile.devices}</dd>
                <dt>Input</dt><dd>{profile.input}</dd>
                <dt>Settings</dt><dd>{profile.settingsVisibility}</dd>
                <dt>Customization</dt><dd>{profile.customization}</dd>
              </dl>
              <div className="dp-grid-2 dp-lx-pros" style={{ gap: 8 }}>
                <div><strong>Strengths</strong><ul>{profile.strengths.map(item => <li key={item}>{item}</li>)}</ul></div>
                <div><strong>Tradeoffs</strong><ul>{profile.tradeoffs.map(item => <li key={item}>{item}</li>)}</ul></div>
              </div>
              {delivered ? (
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => onCompare(mode.id)}><Eye size={14} aria-hidden="true" /> Compare and preview</button>
                  {!current && <button type="button" className="dp-btn dp-btn-sm" onClick={() => onTry(mode.id)}><Play size={14} aria-hidden="true" /> Try it in the app</button>}
                  {!current && <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => onApply(mode.id)}>Use…</button>}
                </div>
              ) : (
                <p className="dp-muted" style={{ margin: 0 }}>Not available yet. It cannot be previewed, tried or chosen until it is delivered.</p>
              )}
            </article>
          );
        })}
      </div>
      <Recommendations module={module} />
    </div>
  );
};

// ── Compare ────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Column {
  key: string;
  title: string;
  mode: PresentationModeId;
  module?: LayoutModuleId;
  status: ImplementationStatus | 'current';
  rows: Array<{ id: string; label: string; text: string }>;
  preview: PreviewSpec;
}

const APP_FIELDS: ReadonlyArray<{ id: keyof typeof MODE_PROFILES.simple; label: string; groups: ComparisonGroup[] }> = [
  { id: 'purpose', label: 'Purpose', groups: [] },
  { id: 'navigation', label: 'Navigation', groups: ['navigation'] },
  { id: 'density', label: 'Visual density', groups: ['density'] },
  { id: 'devices', label: 'Recommended devices', groups: ['devices'] },
  { id: 'input', label: 'Input', groups: ['input', 'accessibility', 'shortcuts'] },
  { id: 'settingsVisibility', label: 'Settings visibility', groups: ['settings'] },
  { id: 'customization', label: 'Customization', groups: ['customization'] },
  { id: 'strengths', label: 'Strengths', groups: [] },
  { id: 'tradeoffs', label: 'Tradeoffs', groups: [] },
];

function customizationRows(module: LayoutModuleId, customization: ModuleCustomization, mode: PresentationModeId) {
  const elements = surfaceForModule(module, mode);
  const rows = elements.map(element => {
    const visible = isElementVisible(element, customization);
    const place = PLACEMENTS.find(item => item.id === elementPlacement(element, customization))?.label ?? '';
    return { id: element.id, label: element.label, text: visible ? (element.placements.length > 1 ? `Shown · ${place}` : 'Shown') : 'Hidden' };
  });
  rows.unshift({ id: 'preset', label: 'Preset', text: customization.preset ? customization.preset : 'Recommended (default)' });
  const exposure = SETTINGS_EXPOSURES.find(item => item.id === (customization.settingsExposure ?? 'shortcut'));
  const chosen = customization.exposedSettings?.length ?? 0;
  const own = Object.keys(customization.settingPlacement ?? {}).length;
  rows.push({
    id: 'settingsExposure', label: 'Settings in the module',
    text: customization.settingsExposure && customization.settingsExposure !== 'shortcut'
      ? `${exposure?.label ?? customization.settingsExposure}${chosen ? ` · ${chosen} chosen` : ''}${own ? ` · ${own} placed individually` : ''}`
      : 'Shortcut (default)',
  });
  if (customization.density) rows.push({ id: 'density', label: 'Density', text: customization.density });
  return rows;
}

const Compare: React.FC<{
  module: LayoutModuleId;
  onModule: (module: LayoutModuleId) => void;
  initialModes: PresentationModeId[];
  initialKind: CompareKind;
  onTry: (mode: PresentationModeId, module?: LayoutModuleId) => void;
  onApply: (mode: PresentationModeId, module?: LayoutModuleId) => void;
  onNavigate: (target: CenterTarget) => void;
}> = ({ module, onModule, initialModes, initialKind, onTry, onApply, onNavigate }) => {
  const layout = useLayout();
  const { settings } = useApp();
  const [kind, setKind] = useState<CompareKind>(initialKind);
  const [modes, setModes] = useState<PresentationModeId[]>(initialModes);
  const [other, setOther] = useState<PresentationModeId>(() => initialModes.find(mode => mode !== layout.resolveSavedModule(module).mode && isDelivered(mode)) ?? 'phone');
  const [singleMode, setSingleMode] = useState<PresentationModeId>(layout.savedShell.mode);
  const [modules, setModules] = useState<LayoutModuleId[]>(() => [module, module === 'tasks' ? 'notes' : 'tasks']);
  const [groups, setGroups] = useState<ComparisonGroup[]>([]);
  const [diffOnly, setDiffOnly] = useState(false);
  const [live, setLive] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 900);
  const [device, setDevice] = useState<PreviewDeviceId>(defaultDevice);
  const [theme, setTheme] = useState<PreviewTheme>(settings.colorScheme === 'dark' ? 'dark' : 'light');
  useEffect(() => { setModes(initialModes); setKind(initialKind); }, [initialKind, initialModes]);

  const currentMode = layout.resolveSavedModule(module).mode;
  const ownCustomizations = layout.context.customizations;
  const overrides = layout.context.moduleOverrides;

  const columns = useMemo<Column[]>(() => {
    const aspects = aspectsFor(groups);
    const moduleColumn = (mod: LayoutModuleId, mode: PresentationModeId, title: string, keep?: boolean): Column => {
      const entry = comparisonEntry(mod, mode);
      return {
        key: `${mod}-${mode}-${title}`, title, mode, module: mod, status: keep ? 'current' : entry.status,
        rows: aspects.map(aspect => ({ id: aspect.id, label: aspect.label, text: entry.aspects[aspect.id] })),
        preview: { shell: mode, module: mod, label: `${layoutModule(mod).label} in ${modeLabel(mode)}` },
      };
    };
    switch (kind) {
      case 'app':
        return modes.map(mode => {
          const profile = MODE_PROFILES[mode];
          const fields = APP_FIELDS.filter(field => groups.length === 0 || field.groups.length === 0 || field.groups.some(group => groups.includes(group)));
          return {
            key: `app-${mode}`, title: modeLabel(mode), mode, status: isDelivered(mode) ? 'delivered' : 'planned',
            rows: fields.map(field => {
              const value = profile[field.id];
              return { id: field.id, label: field.label, text: Array.isArray(value) ? value.join('; ') : String(value ?? '') };
            }),
            preview: { shell: mode, label: `${modeLabel(mode)} for the whole app` },
          };
        });
      case 'module':
        return modes.map(mode => moduleColumn(module, mode, modeLabel(mode)));
      case 'current':
        return [moduleColumn(module, currentMode, `${modeLabel(currentMode)} (now)`, true), moduleColumn(module, other, modeLabel(other))];
      case 'custom': {
        const key = `${module}::${currentMode}`;
        const own = (ownCustomizations[key] ?? {}) as ModuleCustomization;
        const base = { shell: currentMode, module, moduleOverrides: { ...overrides } };
        return [
          { key: 'default', title: 'Default', mode: currentMode, module, status: 'delivered', rows: customizationRows(module, {}, currentMode), preview: { ...base, label: `${layoutModule(module).label} default` } },
          { key: 'custom', title: 'Your customization', mode: currentMode, module, status: 'current', rows: customizationRows(module, own, currentMode), preview: { ...base, customizations: { [key]: own }, label: `${layoutModule(module).label} customized` } },
        ];
      }
      case 'modules':
      default:
        return modules.map(mod => moduleColumn(mod, singleMode, layoutModule(mod).label));
    }
  }, [currentMode, groups, kind, modes, module, modules, other, overrides, ownCustomizations, singleMode]);

  // "Show differences only": keep the rows whose text differs between the columns.
  const differing = useMemo(() => {
    if (columns.length < 2) return null;
    if (kind === 'module' || kind === 'current') return new Set<string>(differingAspects(module, columns.map(column => column.mode)));
    const ids = columns[0].rows.map(row => row.id);
    return new Set(ids.filter(id => new Set(columns.map(column => column.rows.find(row => row.id === id)?.text)).size > 1));
  }, [columns, kind, module]);
  const shownRows = (column: Column) => column.rows.filter(row => !diffOnly || !differing || differing.has(row.id) || row.id === 'status');
  const hasCustomization = Boolean(ownCustomizations[`${module}::${currentMode}`]);

  return (
    <div className="dp-stack" data-testid="layout-compare">
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }} role="radiogroup" aria-label="What to compare">
          {COMPARE_KINDS.map(item => (
            <button key={item.id} type="button" role="radio" aria-checked={kind === item.id} className={`dp-chip${kind === item.id ? ' active' : ''}`} onClick={() => setKind(item.id)}>{item.label}</button>
          ))}
        </div>
        {kind !== 'app' && kind !== 'modules' && (
          <SelectInput label="Module" value={module} onChange={value => onModule(value as LayoutModuleId)} options={moduleOptions()} />
        )}
        {(kind === 'app' || kind === 'module') && <ModeChips label="Layouts to compare" value={modes} onChange={setModes} />}
        {kind === 'current' && (
          <SelectInput label={`Compare ${layoutModule(module).label}’s current layout (${modeLabel(currentMode)}) with`} value={other} onChange={value => setOther(value as PresentationModeId)}
            options={PRESENTATION_MODES.filter(mode => mode.id !== currentMode).map(mode => ({ value: mode.id, label: mode.status === 'delivered' ? mode.label : `${mode.label} (planned)` }))} />
        )}
        {kind === 'modules' && (
          <>
            <SelectInput label="Layout" value={singleMode} onChange={value => setSingleMode(value as PresentationModeId)}
              options={PRESENTATION_MODES.map(mode => ({ value: mode.id, label: mode.status === 'delivered' ? mode.label : `${mode.label} (planned)` }))} />
            <SelectInput label="Add a module" value="" onChange={value => value && setModules(list => list.includes(value as LayoutModuleId) || list.length >= 4 ? list : [...list, value as LayoutModuleId])}
              options={[{ value: '', label: 'Choose a module…', disabled: true }, ...moduleOptions()]} />
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {modules.map(id => (
                <button key={id} type="button" className="dp-chip active" aria-label={`Remove ${layoutModule(id).label}`} onClick={() => setModules(list => list.filter(item => item !== id))}>
                  {layoutModule(id).label} <X size={12} aria-hidden="true" />
                </button>
              ))}
            </div>
          </>
        )}
        {kind === 'custom' && !hasCustomization && (
          <p className="dp-banner" role="note" style={{ margin: 0 }}>
            <span>You have not customized {layoutModule(module).label} in {modeLabel(currentMode)}, so both columns are the same.</span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'module_customization', module })}>Customize it</button>
          </p>
        )}
        <Filters groups={groups} onGroups={setGroups} diffOnly={diffOnly} onDiffOnly={setDiffOnly} />
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'end' }}>
          <ToggleSwitch checked={live} label="Live previews (sample data)" onChange={setLive} />
          {live && (
            <>
              <SelectInput label="Device" value={device} onChange={value => setDevice(value as PreviewDeviceId)}
                options={PREVIEW_DEVICES.map(item => ({ value: item.id, label: `${item.label} (${item.width}×${item.height})` }))} />
              <SelectInput label="Theme" value={theme} onChange={value => setTheme(value as PreviewTheme)} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
            </>
          )}
        </div>
      </section>

      {columns.length === 0 && <StateMessage kind="empty" title="Choose at least one layout or module to compare" />}
      {diffOnly && differing && differing.size === 0 && columns.length > 1 && <p className="dp-muted" role="status">These columns do not differ in the chosen areas.</p>}
      <div className="dp-lx-columns" style={{ ['--lx-cols' as string]: String(Math.max(1, columns.length)) }} role="list" aria-label="Comparison">
        {columns.map(column => {
          const delivered = isDelivered(column.mode);
          const rows = shownRows(column);
          return (
            <article key={column.key} role="listitem" className="dp-card dp-stack dp-lx-column" aria-labelledby={`lx-col-${column.key}`}>
              <div className="dp-between" style={{ gap: 6 }}>
                <h3 id={`lx-col-${column.key}`} style={{ margin: 0 }}>{column.title}</h3>
                {column.status === 'current' ? <span className="dp-lx-status dp-lx-status-current">Yours</span> : <StatusBadge status={column.status} />}
              </div>
              {live && <LayoutPreviewFrame spec={column.preview} device={device} theme={theme} />}
              <dl className="dp-lx-facts">
                {rows.map(row => (
                  <React.Fragment key={row.id}>
                    <dt>{row.label}</dt>
                    <dd>{row.text}</dd>
                  </React.Fragment>
                ))}
              </dl>
              {delivered && kind !== 'custom' && (
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {column.status !== 'current' && <button type="button" className="dp-btn dp-btn-sm" onClick={() => onTry(column.mode, column.module)}><Play size={14} aria-hidden="true" /> Try it</button>}
                  {column.status !== 'current' && <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => onApply(column.mode, column.module)}>Use…</button>}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
};

// ── Matrix ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const Matrix: React.FC<{ onCompare: (module: LayoutModuleId, mode: PresentationModeId) => void }> = ({ onCompare }) => {
  const layout = useLayout();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<LayoutCategoryId | 'all'>('all');
  const [groups, setGroups] = useState<ComparisonGroup[]>([]);
  const [selected, setSelected] = useState<{ module: LayoutModuleId; mode: PresentationModeId } | null>(null);
  const modules = useMemo(() => {
    const words = query.trim().toLowerCase();
    return comparedModules().filter(module => (category === 'all' || module.category === category)
      && (!words || `${module.label} ${module.id} ${(module.aliases ?? []).join(' ')}`.toLowerCase().includes(words)));
  }, [category, query]);
  const entry = selected ? comparisonEntry(selected.module, selected.mode) : null;
  const aspects: Array<{ id: AspectId; label: string }> = aspectsFor(groups);

  return (
    <div className="dp-stack" data-testid="layout-matrix">
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <SearchInput label="Find a module" placeholder="Find a module…" value={query} onChange={setQuery} />
        <SelectInput label="Category" value={category} onChange={value => setCategory(value as LayoutCategoryId | 'all')}
          options={[{ value: 'all', label: 'All categories' }, ...LAYOUT_CATEGORIES.map(item => ({ value: item.id, label: item.label }))]} />
      </section>
      {selected && entry && (
        <section className="dp-card dp-stack" style={{ padding: 14 }} aria-label={`${layoutModule(selected.module).label} in ${modeLabel(selected.mode)}`} data-testid="layout-matrix-details">
          <div className="dp-between">
            <h3 style={{ margin: 0 }}>{layoutModule(selected.module).label} in {modeLabel(selected.mode)}</h3>
            <button type="button" className="dp-icon-btn" aria-label="Close the details" onClick={() => setSelected(null)}><X size={16} aria-hidden="true" /></button>
          </div>
          <StatusBadge status={entry.status} />
          <Filters groups={groups} onGroups={setGroups} />
          <dl className="dp-lx-facts">
            {aspects.map(aspect => (
              <React.Fragment key={aspect.id}><dt>{aspect.label}</dt><dd>{entry.aspects[aspect.id]}</dd></React.Fragment>
            ))}
          </dl>
          {isDelivered(selected.mode) && (
            <button type="button" className="dp-btn dp-btn-sm" style={{ alignSelf: 'start' }} onClick={() => onCompare(selected.module, selected.mode)}>
              <Eye size={14} aria-hidden="true" /> Compare with its current layout
            </button>
          )}
        </section>
      )}
      {modules.length === 0 && <StateMessage kind="empty" title="No modules match" />}
      <div className="dp-lx-matrix-wrap" role="region" aria-label="Module and layout matrix" tabIndex={0}>
        <table className="dp-lx-matrix">
          <caption className="visually-hidden">Every module in every layout. Choose a cell for the full description.</caption>
          <thead>
            <tr>
              <th scope="col">Module</th>
              {PRESENTATION_MODES.map(mode => <th key={mode.id} scope="col">{mode.label}{mode.status === 'delivered' ? '' : ' (planned)'}</th>)}
            </tr>
          </thead>
          <tbody>
            {modules.map(module => {
              const now = layout.resolveSavedModule(module.id).mode;
              return (
                <tr key={module.id} data-module={module.id}>
                  <th scope="row"><span className="dp-row" style={{ gap: 6 }}><RegistryIcon name={module.icon} size={14} /> {module.label}</span></th>
                  {PRESENTATION_MODES.map(mode => {
                    const cell = comparisonEntry(module.id, mode.id);
                    const isSelected = selected?.module === module.id && selected.mode === mode.id;
                    return (
                      <td key={mode.id} className={`dp-lx-cell dp-lx-cell-${cell.status}${now === mode.id ? ' current' : ''}`}>
                        <button type="button" aria-pressed={isSelected} onClick={() => setSelected(isSelected ? null : { module: module.id, mode: mode.id })}
                          aria-label={`${module.label} in ${mode.label}: ${cell.headline}. ${STATUS_TEXT[cell.status]}${now === mode.id ? '. In use now' : ''}`}>
                          <span className="dp-lx-cell-head">{now === mode.id ? 'In use · ' : ''}{STATUS_TEXT[cell.status]}</span>
                          <span>{cell.headline}</span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="dp-muted" style={{ margin: 0, fontSize: '0.8rem' }}>
        “In use” marks the layout each module uses now, including modules with a layout of their own. Game Menu and Computer show each module’s Advanced screen inside their own frame.
      </p>
    </div>
  );
};

// ── Ask ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const Ask: React.FC<{ onCompare: (module: LayoutModuleId, mode: PresentationModeId) => void }> = ({ onCompare }) => {
  const [query, setQuery] = useState('');
  const hits = useMemo(() => searchComparisons(query, 20), [query]);
  return (
    <div className="dp-stack" data-testid="layout-ask">
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <SearchInput label="Ask about layouts" placeholder="Which Music layout has a visible queue?" value={query} onChange={setQuery} />
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Example questions">
          {EXAMPLE_QUESTIONS.map(question => (
            <button key={question} type="button" className="dp-chip" onClick={() => setQuery(question)}><Search size={12} aria-hidden="true" /> {question}</button>
          ))}
        </div>
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.8rem' }}>Answers come from the layout descriptions on this device. Nothing is sent anywhere.</p>
      </section>
      {query.trim() && hits.length === 0 && <StateMessage kind="empty" title="No layout matches" detail="Try other words, such as a module name and what you want to see." />}
      {hits.length > 0 && (
        <ol className="dp-stack dp-lx-hits" aria-label="Matching layouts" role="list">
          {hits.map(hit => {
            const aspect = ASPECTS.find(item => item.id === hit.aspect);
            return (
              <li key={`${hit.module}-${hit.mode}`} className="dp-card dp-stack" style={{ padding: 12, gap: 4 }}>
                <div className="dp-between" style={{ gap: 6 }}>
                  <strong>{layoutModule(hit.module).label} · {modeLabel(hit.mode)}</strong>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => onCompare(hit.module, hit.mode)}>Compare</button>
                </div>
                <span className="dp-muted">{aspect ? `${aspect.label}: ` : ''}{hit.text}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

// ── The Explorer ───────────────────────────────────────────────────────────────────────────────────────────────────

const LayoutExplorer: React.FC<{ initialModule?: LayoutModuleId; onNavigate: (target: CenterTarget) => void }> = ({ initialModule, onNavigate }) => {
  const layout = useLayout();
  const { setActiveView } = useApp();
  const [tab, setTab] = useState<ExplorerTab>(initialModule ? 'compare' : 'overview');
  const [module, setModule] = useState<LayoutModuleId>(initialModule ?? 'today');
  const [compare, setCompare] = useState<{ kind: CompareKind; modes: PresentationModeId[] }>(() => {
    const now = layout.savedShell.mode;
    return { kind: initialModule ? 'module' : 'app', modes: [now, deliveredModes.find(mode => mode !== now) ?? 'advanced'] };
  });
  const [applying, setApplying] = useState<{ mode: PresentationModeId; module?: LayoutModuleId } | null>(null);
  const [restoring, setRestoring] = useState<LayoutChangePlan | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Leftovers of earlier previews (for example after the app was closed with one open) are removed.
  useEffect(() => { void removeLayoutPreviewStorage({ olderThanMs: 6 * 60 * 60 * 1000 }); }, []);
  useEffect(() => { if (initialModule) setModule(initialModule); }, [initialModule]);

  const openCompare = (kind: CompareKind, modes: PresentationModeId[], target?: LayoutModuleId) => {
    if (target) setModule(target);
    setCompare({ kind, modes });
    setTab('compare');
  };
  const tryLayout = (mode: PresentationModeId, target?: LayoutModuleId) => {
    layout.startPreview(target
      ? { label: `${layoutModule(target).label} in ${modeLabel(mode)}`, moduleOverrides: { [target]: mode } }
      : { label: `${modeLabel(mode)} for the whole app`, deviceDefault: mode });
    setActiveView(target ? layoutModule(target).views[0] : 'today');
  };
  const onTabKey = (event: React.KeyboardEvent, index: number) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : delta ? (index + delta + TABS.length) % TABS.length : -1;
    if (next < 0) return;
    event.preventDefault();
    setTab(TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="dp-stack dp-layout-explorer" data-testid="layout-explorer">
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <p style={{ margin: 0 }}>
          The app uses <strong>{modeLabel(layout.savedShell.mode)}</strong>. Compare every layout, see live previews with sample data, try one in the app, then keep it for the whole app or only for the modules you choose.
        </p>
        {layout.context.restorePoint && !restoring && (
          <button type="button" className="dp-btn dp-btn-sm" style={{ alignSelf: 'start' }} onClick={() => setRestoring(layout.planRestore())}>
            Restore the previous layout…
          </button>
        )}
        {restoring && (
          <div className="dp-lx-plan dp-stack" style={{ gap: 6 }} role="group" aria-label="Restore the previous layout">
            <span><strong>Restore the previous layout?</strong> {restoring.summary} Records and settings stay as they are.</span>
            <div className="dp-row" style={{ gap: 8 }}>
              <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void layout.commit(restoring).then(() => setRestoring(null))}>Restore</button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setRestoring(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>
      <div className="dp-row dp-lx-tabs" role="tablist" aria-label="Layout Explorer">
        {TABS.map((item, index) => (
          <button key={item.id} type="button" role="tab" id={`lx-tab-${item.id}`} aria-controls={`lx-panel-${item.id}`} aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1} ref={element => { tabRefs.current[index] = element; }}
            className={`dp-chip${tab === item.id ? ' active' : ''}`} onClick={() => setTab(item.id)} onKeyDown={event => onTabKey(event, index)}>
            {item.label}
          </button>
        ))}
      </div>
      {applying && (
        <ApplyPanel key={`${applying.mode}-${applying.module ?? 'app'}`} mode={applying.mode} module={applying.module} onClose={() => setApplying(null)} onNavigate={onNavigate} />
      )}
      <div role="tabpanel" id={`lx-panel-${tab}`} aria-labelledby={`lx-tab-${tab}`}>
        {tab === 'overview' && (
          <Overview module={module}
            onCompare={mode => openCompare('app', [layout.savedShell.mode === mode ? (deliveredModes.find(item => item !== mode) ?? 'advanced') : layout.savedShell.mode, mode])}
            onTry={mode => tryLayout(mode)}
            onApply={mode => setApplying({ mode })} />
        )}
        {tab === 'compare' && (
          <Compare module={module} onModule={setModule} initialKind={compare.kind} initialModes={compare.modes}
            onTry={tryLayout} onApply={(mode, target) => setApplying({ mode, module: target })} onNavigate={onNavigate} />
        )}
        {tab === 'matrix' && <Matrix onCompare={(target, mode) => openCompare('module', [layout.resolveSavedModule(target).mode, mode].filter((item, index, list) => list.indexOf(item) === index), target)} />}
        {tab === 'features' && (
          <React.Suspense fallback={<p className="dp-muted" role="status">Loading the feature list…</p>}>
            <LayoutFeatureFinder />
          </React.Suspense>
        )}
        {tab === 'ask' && <Ask onCompare={(target, mode) => openCompare('module', [layout.resolveSavedModule(target).mode, mode].filter((item, index, list) => list.indexOf(item) === index), target)} />}
      </div>
    </div>
  );
};

export default LayoutExplorer;
