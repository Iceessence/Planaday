// Prompt 2.4 (UX-24-J1–J9, UX-24-K1–K6, UX-24-F1–F8): choosing layouts for the app and for each module, customizing
// a module's screen, and layout profiles.
//
// Every change is planned first. A change that affects more than one module, or removes a module's own layout, shows
// what will change and asks before it is saved. Nothing here touches records or business settings.

import React, { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Download, Eye, Lock, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useApp } from '../../../core/AppContext';
import { ADVANCED_FEATURE_CATALOG } from '../../../core/interfaceMode';
import { triggerBrowserDownload } from '../../../core/backup';
import { createId } from '../../../core/db';
import {
  LAYOUT_CATEGORIES, LAYOUT_MODULES, searchLayoutModules, type LayoutCategoryId, type LayoutModuleId,
} from '../../../core/layout/layoutModules';
import {
  LAYOUT_SOURCE_LABELS, NEW_COMPONENT_POLICIES, PLACEMENTS, PRESETS, recommendLayouts, SETTINGS_EXPOSURES,
  type LayoutChangePlan, type LayoutDeviceClass, type ModuleCustomization, type NewComponentPolicy, type PresetId, type SettingsExposure,
} from '../../../core/layout/layoutPrefs';
import { exportLayoutProfileFile, importLayoutProfileFile } from '../../../core/layout/layoutTransfer';
import { LayoutReadOnlyNotice } from './LayoutHistoryPanel';
import { useLayout } from '../../../core/layout/useLayout';
import {
  PRESENTATION_MODES, presentationModeDefinition, presentationPlatform, selectablePresentationModes, shouldRecommendPhoneMode,
  type PresentationModeId,
} from '../../../core/presentationMode';
import {
  elementPlacement, elementsIn, isElementVisible, planNewParts, surfaceForModule, withElementMoved, withElementPlacement, withElementVisibility,
} from '../../../core/registry/moduleSurfaces';
import { settingsForModule } from '../../../core/registry/settingsRegistry';
import {
  containersForControl, effectiveContainer, modeAllowsSideColumns, PLACEMENT_FALLBACK_TEXT, settingsContainer, SIDE_COLUMN_MIN_WIDTH, type SettingsContainer,
} from '../../../core/layout/settingsPlacement';
import type { AdvancedFeatureKey } from '../../../core/types';
import { SearchInput, SelectInput, TextInput } from '../../Common/Fields';
import { ModalDialog } from '../../Common/ModalDialog';
import { ListRow, StateMessage, ToggleSwitch } from '../../Common/Mobile';
import { RegistryIcon } from '../../Common/RegistryIcon';
import type { CenterTarget } from '../../../core/registry/settingsCenterCategories';
import { ComputerOptions, GameMenuOptions } from './ShellOptionsPanels';

const PLANNED_NOTE: Partial<Record<PresentationModeId, string>> = {
  minimalist: 'Planned for a later update (Prompt 2.5). Not available yet.',
  custom: 'Planned for a later update (Prompt 2.6). Not available yet.',
};

export const modeLabel = (mode: string) => PRESENTATION_MODES.find(candidate => candidate.id === mode)?.label ?? mode;

/** Shows what a planned change does and asks before saving it. */
export const ConfirmLayoutChange: React.FC<{
  plan: LayoutChangePlan | null;
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ plan, title, onCancel, onConfirm }) => {
  if (!plan) return null;
  const affected = plan.affected.map(id => LAYOUT_MODULES.find(module => module.id === id)?.label ?? id);
  const removed = plan.removedOverrides.map(id => LAYOUT_MODULES.find(module => module.id === id)?.label ?? id);
  return (
    <ModalDialog open title={title} onClose={onCancel} footer={(
      <>
        <button type="button" className="dp-btn" onClick={onCancel}>Cancel</button>
        <button type="button" className="dp-btn dp-btn-primary" onClick={onConfirm} data-testid="confirm-layout-change">Apply</button>
      </>
    )}>
      <div className="dp-stack" style={{ gap: 8 }} data-testid="layout-change-summary">
        <p style={{ margin: 0 }}>{plan.summary}</p>
        <p className="dp-muted" style={{ margin: 0 }}>
          {affected.length === 0 ? 'No module’s layout changes.' : `${affected.length} module${affected.length === 1 ? ' changes' : 's change'} layout${affected.length <= 8 ? `: ${affected.join(', ')}` : ''}.`}
        </p>
        {removed.length > 0 && (
          <p className="dp-banner" role="note" style={{ margin: 0 }}>
            {removed.length} module{removed.length === 1 ? ' loses its' : 's lose their'} own layout{removed.length <= 8 ? ` (${removed.join(', ')})` : ''}. You can restore the previous layout afterwards.
          </p>
        )}
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.8rem' }}>Only layouts change. Records, settings and connections stay as they are.</p>
      </div>
    </ModalDialog>
  );
};

// ── Presentation modes ──────────────────────────────────────────────────────────────────────────────────────────────

export const PresentationModesPanel: React.FC<{ onNavigate: (target: CenterTarget) => void; settingId?: string }> = ({ onNavigate, settingId }) => {
  const layout = useLayout();
  const { settings, patchSettings, devicePrefs, patchDevicePrefs } = useApp();
  const [pending, setPending] = useState<{ plan: LayoutChangePlan; title: string } | null>(null);
  const [chosen, setChosen] = useState<PresentationModeId | null>(null);
  const overrides = LAYOUT_MODULES.filter(module => !layout.inherits(module.id));
  const current = layout.savedShell;

  const apply = async (plan: LayoutChangePlan) => {
    await layout.commit(plan);
    setPending(null);
    setChosen(null);
  };

  const choose = (mode: PresentationModeId) => {
    if (mode === current.mode && !chosen) return;
    if (overrides.length === 0) {
      void apply(layout.plan({ scope: 'global-preserve', mode }));
      return;
    }
    setChosen(mode);
  };

  return (
    <div className="dp-stack" data-testid="presentation-modes-panel">
      <LayoutReadOnlyNotice />
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <h3 style={{ margin: 0 }}>Layout for the whole app on this device</h3>
        <p className="dp-muted" style={{ margin: 0 }}>
          Now: <strong>{modeLabel(current.mode)}</strong> · {LAYOUT_SOURCE_LABELS[current.source]}. Modules follow this unless you give one its own layout.
        </p>
        <div className="dp-presentation-modes" role="radiogroup" aria-label="Layout for the whole app">
          {PRESENTATION_MODES.map(mode => {
            const delivered = mode.status === 'delivered';
            return (
              <button key={mode.id} type="button" role="radio" aria-checked={current.mode === mode.id} disabled={!delivered}
                className={`dp-card dp-presentation-mode${current.mode === mode.id ? ' active' : ''}${delivered ? '' : ' planned'}`}
                data-mode={mode.id} onClick={() => delivered && choose(mode.id)}>
                <strong>{mode.label}</strong>
                <span className="dp-muted">{delivered ? mode.description : PLANNED_NOTE[mode.id] ?? 'Not available yet.'}</span>
              </button>
            );
          })}
        </div>
        {chosen && (
          <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }} role="group" aria-label="Apply the new layout">
            <strong>Use {modeLabel(chosen)} for the whole app</strong>
            <span className="dp-muted">{overrides.length} module{overrides.length === 1 ? ' has' : 's have'} its own layout.</span>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="dp-btn dp-btn-primary" onClick={() => void apply(layout.plan({ scope: 'global-preserve', mode: chosen }))}>
                Keep their own layouts
              </button>
              <button type="button" className="dp-btn" onClick={() => setPending({ plan: layout.plan({ scope: 'global-reset', mode: chosen }), title: `Use ${modeLabel(chosen)} everywhere` })}>
                Use it for every module…
              </button>
              <button type="button" className="dp-btn dp-btn-ghost" onClick={() => setChosen(null)}>Cancel</button>
            </div>
          </div>
        )}
        {shouldRecommendPhoneMode(presentationPlatform(), devicePrefs.presentationMode) && !devicePrefs.phoneModeRecommendationDismissed && (
          <div className="dp-banner" role="note">
            <span>Phone is designed for this phone: every Advanced feature with bottom navigation, sheets and system Back.</span>
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => choose('phone')}>Use Phone</button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void patchDevicePrefs({ phoneModeRecommendationDismissed: true })}>Not now</button>
          </div>
        )}
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'module_customization' })}>
            Module layouts ({overrides.length} with their own)
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'layout_explorer' })}>Compare layouts</button>
          {layout.context.restorePoint && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => {
              const plan = layout.planRestore();
              if (plan) setPending({ plan, title: 'Restore the previous layout' });
            }}>
              <RotateCcw size={14} aria-hidden="true" /> Restore previous layout
            </button>
          )}
        </div>
      </section>

      <Recommendations />

      {current.mode === 'computer' ? (
        <><ComputerOptions settingId={settingId} /><GameMenuOptions settingId={settingId} /></>
      ) : (
        <><GameMenuOptions settingId={settingId} /><ComputerOptions settingId={settingId} /></>
      )}

      {(settings.interfaceMode ?? 'advanced') === 'simple' && (
        <section className="dp-card dp-stack" style={{ padding: 14 }}>
          <h3 style={{ margin: 0 }}>Advanced features while using Simple</h3>
          <div className="dp-grid-2" style={{ gap: 8 }}>
            {ADVANCED_FEATURE_CATALOG.map(feature => {
              const checked = feature.key === 'task_carry_forward'
                ? Boolean(settings.carryForwardTasksInSimpleMode || settings.simpleModeOverrides?.task_carry_forward)
                : Boolean(settings.simpleModeOverrides?.[feature.key]);
              return (
                <ListRow key={feature.key} title={feature.label} subtitle={feature.description}
                  trailing={<ToggleSwitch checked={checked} label={feature.label} hideLabel onChange={on => {
                    const next: Partial<Record<AdvancedFeatureKey, boolean>> = { ...(settings.simpleModeOverrides ?? {}), [feature.key]: on };
                    void patchSettings({ simpleModeOverrides: next, ...(feature.key === 'task_carry_forward' ? { carryForwardTasksInSimpleMode: on } : {}) });
                  }} />} />
              );
            })}
          </div>
        </section>
      )}

      <ConfirmLayoutChange plan={pending?.plan ?? null} title={pending?.title ?? ''} onCancel={() => setPending(null)} onConfirm={() => { if (pending) void apply(pending.plan); }} />
    </div>
  );
};

const PREFERENCES = [
  ['simplicity', 'Simplicity'], ['detail', 'Detail'], ['touch', 'Touch'], ['menus', 'Large menus'], ['multitasking', 'Multitasking'], ['customization', 'Customization'],
] as const;

export const Recommendations: React.FC<{ module?: LayoutModuleId }> = ({ module }) => {
  const [preference, setPreference] = useState<(typeof PREFERENCES)[number][0] | ''>('');
  const width = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const coarse = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const items = recommendLayouts({ platform: presentationPlatform(), viewportWidth: width, coarsePointer: coarse, ...(preference ? { preference } : {}), ...(module ? { module } : {}) });
  return (
    <section className="dp-card dp-stack" style={{ padding: 14 }} aria-label="Layout recommendations">
      <h3 style={{ margin: 0 }}>Recommended for this device</h3>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }} role="group" aria-label="What matters most">
        {PREFERENCES.map(([id, label]) => (
          <button key={id} type="button" className={`dp-chip${preference === id ? ' active' : ''}`} aria-pressed={preference === id} onClick={() => setPreference(preference === id ? '' : id)}>{label}</button>
        ))}
      </div>
      <ul className="dp-stack" style={{ margin: 0, paddingLeft: 18, gap: 4 }}>
        {items.map(item => (
          <li key={item.mode}>
            <strong>{modeLabel(item.mode)}</strong>{presentationModeDefinition(item.mode).status !== 'delivered' ? ' (not available yet)' : ''} — {item.reason}
          </li>
        ))}
      </ul>
    </section>
  );
};

/** Whether a layout offers an exposure: side columns are not part of the Phone layout (a stored choice is kept). */
function exposureOffered(id: string, mode: PresentationModeId): boolean {
  return !((id === 'sidebar' || id === 'panel') && !modeAllowsSideColumns(mode));
}

/** What the chosen container does in this layout, including when it falls back. */
function containerNote(id: SettingsExposure, mode: PresentationModeId): string {
  if (id === 'hidden' || id === 'shortcut') return '';
  const container = settingsContainer(id);
  const shown = effectiveContainer(id, mode, true);
  if (shown.fallback === 'mode') return `${container.label}: ${PLACEMENT_FALLBACK_TEXT.mode} In ${modeLabel(mode)} they appear in the ${settingsContainer(shown.container).label.toLowerCase()}.`;
  if (container.side) {
    const fallback = settingsContainer(effectiveContainer(id, mode, false).container).label.toLowerCase();
    return `${container.description} Needs a module area at least ${SIDE_COLUMN_MIN_WIDTH} px wide; narrower, they appear in the ${fallback} until there is room.`;
  }
  return container.description;
}

// ── Module layouts and customization ────────────────────────────────────────────────────────────────────────────────

export const ModuleCustomizer: React.FC<{ module: LayoutModuleId; mode: PresentationModeId }> = ({ module, mode }) => {
  const layout = useLayout();
  const customization = layout.customizationFor(module, mode);
  const elements = surfaceForModule(module, mode);
  const exposable = settingsForModule(module).filter(setting => setting.localExposure);
  const [confirmReset, setConfirmReset] = useState(false);
  const save = (next: ModuleCustomization) => void layout.saveCustomization(module, mode, next);
  const policy = layout.newComponentPolicy;
  // Prompt 2.4.1A4 (Checkpoint O): parts added after this screen was customized, and where the policy put them.
  const newParts = planNewParts(module, customization, policy).filter(part => part.element.modes.includes(mode));
  const exposure: SettingsExposure = customization.settingsExposure ?? 'shortcut';
  const placementsInUse = [...new Set(elements.map(element => elementPlacement(element, customization, policy)))];
  // Containers need settings to hold; side columns are not part of the Phone layout. A stored choice is always kept.
  const offered = (id: string) => (id === 'hidden' || id === 'shortcut' || exposable.length > 0) && exposureOffered(id, mode);
  // Chosen settings first, in the user's order, then the rest in registry order.
  const orderedExposable = [
    ...(customization.exposedSettings ?? []).map(id => exposable.find(setting => setting.id === id)).filter((setting): setting is (typeof exposable)[number] => Boolean(setting)),
    ...exposable.filter(setting => !(customization.exposedSettings ?? []).includes(setting.id)),
  ];

  return (
    <div className="dp-stack dp-module-customizer" data-testid="module-customizer" data-module={module} style={{ gap: 12 }}>
      <p className="dp-muted" style={{ margin: 0 }}>Changes apply to {LAYOUT_MODULES.find(m => m.id === module)?.label} in the {modeLabel(mode)} layout on this device, and show at once.</p>
      {elements.length > 0 && (
        <SelectInput label="Preset" value={customization.preset ?? 'recommended'}
          options={PRESETS.map(preset => ({ value: preset.id, label: `${preset.label} — ${preset.description}` }))}
          onChange={preset => save({ ...customization, preset: preset as PresetId })} />
      )}

      {newParts.length > 0 && (
        <section className="dp-card dp-stack" style={{ padding: 12, gap: 6 }} data-testid="module-new-parts" aria-labelledby={`new-parts-${module}`}>
          <strong id={`new-parts-${module}`}>New since you customized this screen</strong>
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>An update added these after you customized {LAYOUT_MODULES.find(m => m.id === module)?.label} in {modeLabel(mode)}. Nothing you placed moved; choose what to do with each.</p>
          {newParts.map(part => (
            <div key={part.element.id} className="dp-setting-row" data-new-part={part.element.id} data-outcome={part.outcome}>
              <div className="dp-setting-text">
                <span className="dp-setting-label">{part.element.label}</span>
                <span className="dp-setting-description">{part.element.description} {part.note}</span>
              </div>
              <div className="dp-setting-field dp-row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {part.outcome === 'placed' ? (
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => save(withElementVisibility(customization, part.element, false))}>Undo</button>
                ) : (
                  <>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => save(withElementPlacement(withElementVisibility(customization, part.element, true), part.element, part.element.placements[0]))}>Show it in its place</button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => save(withElementVisibility(customization, part.element, false))}>{part.visible ? 'Hide it' : 'Keep it hidden'}</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {elements.length > 0 ? (
        <fieldset className="dp-stack" style={{ gap: 6, border: 0, padding: 0, margin: 0 }}>
          <legend className="dp-setting-label">Sections and buttons</legend>
          {elements.map(element => {
            const visible = isElementVisible(element, customization, policy);
            const placement = elementPlacement(element, customization, policy);
            return (
              <div key={element.id} className="dp-setting-row" data-element-id={element.id}>
                <div className="dp-setting-text">
                  <span className="dp-setting-label">{element.label}{element.essential && <Lock size={12} aria-label=" (always available)" style={{ marginLeft: 4 }} />}</span>
                  <span className="dp-setting-description">{element.description}{element.essential ? ' Always available; it can be moved but not hidden.' : ''}</span>
                </div>
                <div className="dp-setting-field dp-row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {element.placements.length > 1 && (
                    <SelectInput label={`Place ${element.label}`} hideLabel value={placement}
                      options={element.placements.map(id => ({ value: id, label: PLACEMENTS.find(p => p.id === id)?.label ?? id }))}
                      onChange={next => save(withElementPlacement(customization, element, next))} />
                  )}
                  <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" aria-label={`Move ${element.label} earlier`} onClick={() => save(withElementMoved(customization, module, placement, element.id, -1, policy))}><ArrowUp size={14} aria-hidden="true" /></button>
                  <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" aria-label={`Move ${element.label} later`} onClick={() => save(withElementMoved(customization, module, placement, element.id, 1, policy))}><ArrowDown size={14} aria-hidden="true" /></button>
                  <ToggleSwitch checked={visible} disabled={element.essential} label={`Show ${element.label}`} hideLabel onChange={on => save(withElementVisibility(customization, element, on))} />
                </div>
              </div>
            );
          })}
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.8rem' }}>
            Order now: {placementsInUse.map(placement => `${PLACEMENTS.find(p => p.id === placement)?.label}: ${elementsIn(module, placement, customization, policy).map(e => e.label).join(', ') || '—'}`).join(' · ')}
          </p>
        </fieldset>
      ) : (
        <p className="dp-muted" style={{ margin: 0 }} data-testid="module-customizer-no-elements">In the {modeLabel(mode)} layout this screen has no sections or buttons to show, hide or move; how the module reaches its settings applies.</p>
      )}

      <SelectInput label="Settings inside this module" value={exposure}
        options={SETTINGS_EXPOSURES.filter(item => offered(item.id) || item.id === exposure)
          .map(item => ({ value: item.id, label: `${item.label} — ${item.description}${offered(item.id) ? '' : ' (not available here)'}` }))}
        onChange={next => save({ ...customization, settingsExposure: next as SettingsExposure })} />
      {exposable.length === 0 ? (
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }} data-testid="module-settings-exposure-note">This module has no settings that can be shown inside it yet, so it offers the shortcut or nothing; all of its settings are in the Settings Center.</p>
      ) : exposure !== 'hidden' && exposure !== 'shortcut' && (
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }} data-testid="module-settings-exposure-note">{containerNote(exposure, mode)}</p>
      )}
      <div className="dp-setting-row" data-testid="module-layout-shortcut-toggle">
        <div className="dp-setting-text">
          <span className="dp-setting-label">Layout shortcut in this module</span>
          <span className="dp-setting-description">Adds a Layout entry beside Settings that opens this module in the Layout Explorer. Off unless you turn it on.</span>
        </div>
        <ToggleSwitch checked={customization.layoutShortcut === true} label="Layout shortcut in this module" hideLabel onChange={on => save({ ...customization, layoutShortcut: on || undefined })} />
      </div>
      {exposable.length > 0 && exposure !== 'hidden' && exposure !== 'shortcut' && (
        <fieldset className="dp-stack" style={{ gap: 4, border: 0, padding: 0, margin: 0 }} data-testid="module-exposed-settings">
          <legend className="dp-setting-label">Settings to show in the module</legend>
          <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>Shown in this order. Each one uses the container above unless you choose its own.</p>
          {orderedExposable.map(setting => {
            const exposedList = customization.exposedSettings ?? [];
            const on = exposedList.includes(setting.id);
            const index = exposedList.indexOf(setting.id);
            const own = customization.settingPlacement?.[setting.id];
            const fits = containersForControl(setting.control.kind).filter(id => exposureOffered(id, mode) || id === own);
            const requested: SettingsContainer = own ?? (exposure as SettingsContainer);
            const shown = effectiveContainer(requested, mode, true);
            const misfit = !settingsContainer(shown.container).fits.includes(setting.control.kind);
            const note = misfit ? PLACEMENT_FALLBACK_TEXT.control : shown.fallback === 'mode' ? `${PLACEMENT_FALLBACK_TEXT.mode} (${settingsContainer(shown.container).label})` : null;
            const move = (step: -1 | 1) => {
              const list = [...exposedList];
              const target = index + step;
              if (index < 0 || target < 0 || target >= list.length) return;
              [list[index], list[target]] = [list[target], list[index]];
              save({ ...customization, exposedSettings: list });
            };
            return (
              <div key={setting.id} className="dp-setting-row" data-exposable-setting={setting.id}>
                <div className="dp-setting-text">
                  <span className="dp-setting-label">{setting.label}</span>
                  <span className="dp-setting-description">{setting.description}</span>
                  {on && note && <span className="dp-setting-scope" data-testid="module-setting-fallback-note">{note}</span>}
                </div>
                <div className="dp-setting-field dp-row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  {on && (
                    <SelectInput label={`Where ${setting.label} appears`} hideLabel value={own ?? ''}
                      options={[{ value: '', label: `Same as the module (${settingsContainer(exposure as SettingsContainer).label})` },
                        ...fits.map(id => ({ value: id, label: settingsContainer(id).label }))]}
                      onChange={next => {
                        const map = { ...(customization.settingPlacement ?? {}) };
                        if (next) map[setting.id] = next as SettingsContainer; else delete map[setting.id];
                        save({ ...customization, settingPlacement: Object.keys(map).length ? map : undefined });
                      }} />
                  )}
                  {on && <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" aria-label={`Move ${setting.label} earlier`} disabled={index <= 0} onClick={() => move(-1)}><ArrowUp size={14} aria-hidden="true" /></button>}
                  {on && <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" aria-label={`Move ${setting.label} later`} disabled={index >= exposedList.length - 1} onClick={() => move(1)}><ArrowDown size={14} aria-hidden="true" /></button>}
                  <ToggleSwitch checked={on} label={`Show ${setting.label} in the module`} hideLabel onChange={next => {
                    const list = exposedList.filter(id => id !== setting.id);
                    if (next) list.push(setting.id);
                    const map = { ...(customization.settingPlacement ?? {}) };
                    if (!next) delete map[setting.id];
                    save({ ...customization, exposedSettings: list, settingPlacement: Object.keys(map).length ? map : undefined });
                  }} />
                </div>
              </div>
            );
          })}
        </fieldset>
      )}
      {elements.length > 0 && (
        <SelectInput label="Spacing" value={customization.density ?? 'comfortable'} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]}
          onChange={density => save({ ...customization, density: density as 'comfortable' | 'compact' })} />
      )}
      <div className="dp-row" style={{ gap: 8 }}>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => setConfirmReset(true)} disabled={Object.keys(customization).length === 0}>
          <RotateCcw size={14} aria-hidden="true" /> Reset this screen
        </button>
      </div>
      <ModalDialog open={confirmReset} title="Reset this screen?" onClose={() => setConfirmReset(false)} footer={(
        <>
          <button type="button" className="dp-btn" onClick={() => setConfirmReset(false)}>Cancel</button>
          <button type="button" className="dp-btn dp-btn-primary" onClick={() => { void layout.saveCustomization(module, mode, null); setConfirmReset(false); }}>Reset</button>
        </>
      )}>
        <p style={{ margin: 0 }}>Sections, buttons and settings access go back to the Recommended preset for this module in {modeLabel(mode)}. Other layouts and modules keep their choices.</p>
      </ModalDialog>
    </div>
  );
};

export const ModuleLayoutsPanel: React.FC<{ target: CenterTarget; onNavigate: (target: CenterTarget) => void }> = ({ target, onNavigate }) => {
  const layout = useLayout();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<LayoutCategoryId | 'all'>('all');
  const [ownOnly, setOwnOnly] = useState(false);
  const [selected, setSelected] = useState<LayoutModuleId[]>([]);
  const [bulkMode, setBulkMode] = useState<string>('');
  const [expanded, setExpanded] = useState<LayoutModuleId | null>(target.module ?? null);
  const [pending, setPending] = useState<{ plan: LayoutChangePlan; title: string } | null>(null);
  const modes = selectablePresentationModes();

  const modules = useMemo(() => {
    const base = query.trim() ? searchLayoutModules(query) : [...LAYOUT_MODULES];
    return base.filter(module => (category === 'all' || module.category === category) && (!ownOnly || !layout.inherits(module.id)));
  }, [category, layout, ownOnly, query]);

  const commitOrConfirm = (plan: LayoutChangePlan, title: string) => {
    if (plan.requiresConfirmation) setPending({ plan, title });
    else void layout.commit(plan);
  };

  const setModule = (module: LayoutModuleId, value: string) => {
    if (value === 'inherit') commitOrConfirm(layout.plan({ scope: 'inherit', modules: [module] }), 'Follow the app layout');
    else commitOrConfirm(layout.plan({ scope: 'module', module, mode: value as PresentationModeId }), `Use ${modeLabel(value)}`);
  };

  return (
    <div className="dp-stack" data-testid="module-layouts-panel">
      <LayoutReadOnlyNotice />
      <section className="dp-card dp-stack" style={{ padding: 14 }} data-testid="new-component-policy">
        <SelectInput label="When an update adds a part to a screen you customized" value={layout.newComponentPolicy}
          options={NEW_COMPONENT_POLICIES.map(policy => ({ value: policy.id, label: policy.label }))}
          onChange={value => void layout.setNewComponentPolicy(value as NewComponentPolicy)} />
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
          {NEW_COMPONENT_POLICIES.find(policy => policy.id === layout.newComponentPolicy)?.description} Screens you have not customized follow Planaday’s design. A part that is always available, such as a screen’s main button, always shows.
        </p>
      </section>
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <p className="dp-muted" style={{ margin: 0 }}>
          The app uses <strong>{modeLabel(layout.savedShell.mode)}</strong>. Give any module its own layout, or let it follow the app. Open a module to choose what its screen shows.
        </p>
        <SearchInput label="Find a module" placeholder="Find a module…" value={query} onChange={setQuery} />
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Module category">
          <button type="button" className={`dp-chip${category === 'all' ? ' active' : ''}`} aria-pressed={category === 'all'} onClick={() => setCategory('all')}>All</button>
          {LAYOUT_CATEGORIES.map(item => (
            <button key={item.id} type="button" className={`dp-chip${category === item.id ? ' active' : ''}`} aria-pressed={category === item.id} onClick={() => setCategory(item.id)}>{item.label}</button>
          ))}
        </div>
        <ToggleSwitch checked={ownOnly} label="Only modules with their own layout" onChange={setOwnOnly} />
        {selected.length > 0 && (
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }} role="group" aria-label="Change selected modules">
            <span>{selected.length} selected</span>
            <SelectInput label="Layout for selected modules" hideLabel value={bulkMode} onChange={setBulkMode}
              options={[{ value: '', label: 'Choose a layout…', disabled: true }, { value: 'inherit', label: 'Follow the app layout' }, ...modes.map(mode => ({ value: mode.id, label: mode.label }))]} />
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={!bulkMode} onClick={() => {
              const plan = bulkMode === 'inherit'
                ? layout.plan({ scope: 'inherit', modules: selected })
                : layout.plan({ scope: 'modules', modules: selected, mode: bulkMode as PresentationModeId });
              setPending({ plan, title: `Change ${selected.length} modules` });
            }}>Apply…</button>
            <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={() => setSelected([])}>Clear</button>
          </div>
        )}
        {category !== 'all' && (
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <span className="dp-muted">Whole category:</span>
            {modes.map(mode => (
              <button key={mode.id} type="button" className="dp-btn dp-btn-sm" onClick={() => setPending({ plan: layout.plan({ scope: 'category', category, mode: mode.id }), title: `${LAYOUT_CATEGORIES.find(c => c.id === category)?.label}: ${mode.label}` })}>{mode.label}</button>
            ))}
          </div>
        )}
      </section>

      {modules.length === 0 && <StateMessage kind="empty" title="No modules match" />}
      <div className="dp-stack" style={{ gap: 6 }} role="list" aria-label="Modules">
        {modules.map(module => {
          const resolved = layout.resolveSavedModule(module.id);
          const inherits = layout.inherits(module.id);
          const own = layout.context.moduleOverrides[module.id];
          const value = inherits ? 'inherit' : (own ?? resolved.mode);
          const open = expanded === module.id;
          return (
            <div key={module.id} role="listitem" className={`dp-card dp-module-layout-row${open ? ' open' : ''}`} data-module={module.id}>
              <div className="dp-row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input type="checkbox" aria-label={`Select ${module.label}`} checked={selected.includes(module.id)}
                  onChange={event => setSelected(list => event.target.checked ? [...list, module.id] : list.filter(id => id !== module.id))} />
                <RegistryIcon name={module.icon} />
                <span className="dp-stack" style={{ gap: 0, flex: 1, minWidth: 140 }}>
                  <strong>{module.label}</strong>
                  <span className="dp-muted" style={{ fontSize: '0.78rem' }}>{modeLabel(resolved.mode)} · {LAYOUT_SOURCE_LABELS[resolved.source]}</span>
                </span>
                <SelectInput label={`Layout for ${module.label}`} hideLabel value={modes.some(mode => mode.id === value) || value === 'inherit' ? value : 'inherit'}
                  onChange={next => setModule(module.id, next)}
                  options={[{ value: 'inherit', label: `Follow the app (${modeLabel(layout.savedShell.mode)})` }, ...modes.map(mode => ({ value: mode.id, label: mode.label }))]} />
                <button type="button" className="dp-btn dp-btn-sm" aria-expanded={open} onClick={() => setExpanded(open ? null : module.id)}>
                  {open ? 'Close' : 'Customize'}
                </button>
              </div>
              {own && !modes.some(mode => mode.id === own) && (
                <p className="dp-muted" style={{ margin: '6px 0 0', fontSize: '0.78rem' }}>Saved choice “{modeLabel(own)}” is not available in this version; it is kept and used once available.</p>
              )}
              {open && (
                <div style={{ marginTop: 10 }}>
                  <ModuleCustomizer module={module.id} mode={resolved.mode} />
                  <div className="dp-row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'module_settings', module: module.id })}>{module.label} settings</button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => onNavigate({ category: 'layout_explorer', module: module.id })}>Compare its layouts</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <ConfirmLayoutChange plan={pending?.plan ?? null} title={pending?.title ?? ''} onCancel={() => setPending(null)}
        onConfirm={() => { if (pending) void layout.commit(pending.plan).then(() => { setPending(null); setSelected([]); setBulkMode(''); }); }} />
    </div>
  );
};

// ── Layout profiles ─────────────────────────────────────────────────────────────────────────────────────────────────

const DEVICE_CLASSES: Array<{ value: LayoutDeviceClass; label: string }> = [
  { value: 'any', label: 'Any device' }, { value: 'phone', label: 'Phones' }, { value: 'tablet', label: 'Tablets' }, { value: 'desktop', label: 'Computers' },
];

export const LayoutProfilesPanel: React.FC = () => {
  const layout = useLayout();
  const { pushToast, settings } = useApp();
  const [name, setName] = useState('');
  const [deviceClass, setDeviceClass] = useState<LayoutDeviceClass>('any');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [pending, setPending] = useState<{ plan: LayoutChangePlan; title: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const activeId = layout.context.activeLayoutProfileId;

  const all = [...layout.builtInProfiles, ...layout.profiles.filter(profile => !profile.builtIn)];

  return (
    <div className="dp-stack" data-testid="layout-profiles-panel">
      <LayoutReadOnlyNotice />
      <section className="dp-card dp-stack" style={{ padding: 14 }}>
        <p className="dp-muted" style={{ margin: 0 }}>
          A layout profile is a named set of layout choices: the app layout, each module’s own layout and each screen’s customization. Profiles are saved on this installation and never change records or settings.
        </p>
        <p style={{ margin: 0 }}>Active: <strong>{layout.activeProfile?.name ?? 'None — this device’s own choices'}</strong></p>
        <form className="dp-row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }} onSubmit={event => {
          event.preventDefault();
          if (!name.trim()) return;
          void layout.createProfile(name.trim(), deviceClass).then(profile => { setName(''); pushToast(`Saved “${profile.name}”.`); });
        }}>
          <TextInput label="Save the current layout as" value={name} onChange={setName} maxLength={60} placeholder="Profile name" />
          <SelectInput label="For" value={deviceClass} onChange={value => setDeviceClass(value as LayoutDeviceClass)} options={DEVICE_CLASSES} />
          <button type="submit" className="dp-btn dp-btn-primary" disabled={!name.trim()}>Save profile</button>
        </form>
        <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => fileRef.current?.click()}><Upload size={14} aria-hidden="true" /> Import a profile</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void file.text().then(text => {
              const { profile, warnings } = importLayoutProfileFile(text, createId('lp'));
              return layout.addImportedProfile(profile).then(() => pushToast(`Imported “${profile.name}”.${warnings.length ? ` ${warnings.join(' ')}` : ''}`));
            }).catch(error => pushToast(error instanceof Error ? error.message : 'That file is not a layout profile.', { tone: 'danger' }));
          }} />
          {activeId && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => {
              void layout.commit({ ...layout.plan({ scope: 'inherit', modules: [] }), context: { ...layout.context, activeLayoutProfileId: null } });
            }}>Stop using the profile</button>
          )}
        </div>
      </section>

      <div className="dp-stack" style={{ gap: 6 }} role="list" aria-label="Layout profiles">
        {all.map(profile => {
          const active = profile.id === activeId;
          return (
            <div key={profile.id} role="listitem" className={`dp-card dp-stack${active ? ' active' : ''}`} style={{ padding: 12, gap: 6 }} data-profile={profile.id}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span className="dp-stack" style={{ gap: 0 }}>
                  <strong>{profile.name}{active ? ' · active' : ''}{profile.builtIn ? ' · built in' : ''}</strong>
                  <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                    {profile.description ?? `${profile.defaultMode ? modeLabel(profile.defaultMode) : 'Device default'} for the app; ${Object.keys(profile.moduleOverrides).length} module layouts; ${DEVICE_CLASSES.find(c => c.value === profile.deviceClass)?.label}.`}
                  </span>
                </span>
              </div>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={active} onClick={() => {
                  const plan = layout.planProfile(profile.id);
                  if (plan) setPending({ plan, title: `Apply “${profile.name}”` });
                }}>Apply…</button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => layout.startPreview({ label: profile.name, profileId: profile.id })}><Eye size={14} aria-hidden="true" /> Try</button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void layout.duplicateProfile(profile.id).then(copy => pushToast(`Created “${copy.name}”.`))}><Copy size={14} aria-hidden="true" /> Duplicate</button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => {
                  const stored = Array.isArray(settings.layoutProfiles) ? (settings.layoutProfiles as unknown[]).find(entry => typeof entry === 'object' && entry !== null && (entry as { id?: unknown }).id === profile.id) : undefined;
                  triggerBrowserDownload(JSON.stringify(exportLayoutProfileFile(profile, stored), null, 2), `planaday-layout-${profile.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`);
                }}><Download size={14} aria-hidden="true" /> Export</button>
                {!profile.builtIn && <>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setRenaming({ id: profile.id, name: profile.name })}>Rename</button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => void layout.saveCurrentIntoProfile(profile.id).then(() => pushToast(`Updated “${profile.name}” from the current layout.`))}>Save current layout into it</button>
                  <button type="button" className="dp-btn dp-btn-sm dp-btn-danger" onClick={() => setDeleting(profile.id)}><Trash2 size={14} aria-hidden="true" /> Delete</button>
                </>}
              </div>
            </div>
          );
        })}
      </div>

      <ModalDialog open={Boolean(renaming)} title="Rename profile" onClose={() => setRenaming(null)} footer={(
        <>
          <button type="button" className="dp-btn" onClick={() => setRenaming(null)}>Cancel</button>
          <button type="button" className="dp-btn dp-btn-primary" disabled={!renaming?.name.trim()} onClick={() => { if (renaming) void layout.renameProfile(renaming.id, renaming.name.trim()).then(() => setRenaming(null)); }}>Save</button>
        </>
      )}>
        {renaming && <TextInput label="Name" value={renaming.name} maxLength={60} onChange={value => setRenaming({ ...renaming, name: value })} />}
      </ModalDialog>
      <ModalDialog open={Boolean(deleting)} title="Delete this profile?" onClose={() => setDeleting(null)} footer={(
        <>
          <button type="button" className="dp-btn" onClick={() => setDeleting(null)}>Cancel</button>
          <button type="button" className="dp-btn dp-btn-danger" onClick={() => { if (deleting) void layout.deleteProfile(deleting).then(() => setDeleting(null)); }}>Delete</button>
        </>
      )}>
        <p style={{ margin: 0 }}>The profile is removed from this installation. Your current layout, records and settings stay as they are.</p>
      </ModalDialog>
      <ConfirmLayoutChange plan={pending?.plan ?? null} title={pending?.title ?? ''} onCancel={() => setPending(null)} onConfirm={() => { if (pending) void layout.commit(pending.plan).then(() => setPending(null)); }} />
    </div>
  );
};
