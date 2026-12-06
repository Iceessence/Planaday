// Prompt 2.4 (UX-24-D4): one control for one registered setting. The Settings Center, a module's settings page and a
// setting a user exposes inside a module all render this control, which reads and writes the setting's one stored
// value through the registry: changing it anywhere changes it everywhere.

import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useApp } from '../../../core/AppContext';
import {
  planSettingWrite, readSetting, SETTING_SCOPE_LABELS, validateSettingValue, type SettingDefinition,
} from '../../../core/registry/settingsRegistry';
import { NumericInput, SelectInput, TextInput } from '../../Common/Fields';
import { ToggleSwitch } from '../../Common/Mobile';
import { openSettingsTarget } from './settingsNavigation';

/**
 * The one way to read and change a registered setting's stored value (validation, then the registry's own write).
 * The Settings Center rows and every in-module placement, including menu items, use it.
 */
export function useSettingValue(setting: SettingDefinition): { value: unknown; error: string | null; commit: (next: unknown) => Promise<void> } {
  const { settings, devicePrefs, patchSettings, patchDevicePrefs, pushToast } = useApp();
  const value = readSetting(setting, settings, devicePrefs);
  const [error, setError] = useState<string | null>(null);
  const commit = async (next: unknown) => {
    const problem = validateSettingValue(setting, next);
    setError(problem);
    if (problem) return;
    try {
      const write = planSettingWrite(setting, next, settings, devicePrefs);
      if (write.settings) await patchSettings(write.settings);
      if (write.device) await patchDevicePrefs(write.device);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'That setting could not be saved.', { tone: 'danger' });
    }
  };
  return { value, error, commit };
}

export const SettingControl: React.FC<{
  setting: SettingDefinition;
  highlighted?: boolean;
  /** Show where the value applies (Settings Center); omitted inside modules. */
  showScope?: boolean;
  /** Opens a panel setting's editor; defaults to opening it in the Settings Center. */
  onOpenPanel?: (setting: SettingDefinition) => void;
  /** Prompt 2.4.1: a one-line row for header and toolbar placements (the description stays available to assistive technology). */
  compact?: boolean;
}> = ({ setting, highlighted, showScope = true, onOpenPanel, compact = false }) => {
  const { value, error, commit } = useSettingValue(setting);
  const rowRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (highlighted) rowRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [highlighted]);

  const control = setting.control;
  const labelId = `dp-setting-${setting.id.replace(/[^a-z0-9]/gi, '-')}`;
  let field: React.ReactNode = null;
  switch (control.kind) {
    case 'toggle':
      field = <ToggleSwitch checked={Boolean(value)} label={setting.label} hideLabel onChange={checked => void commit(checked)} />;
      break;
    case 'select': {
      const options = control.options.map(option => ({ value: String(option.value), label: option.label }));
      const current = String(value ?? '');
      field = (
        <SelectInput label={setting.label} hideLabel value={options.some(option => option.value === current) ? current : ''}
          options={options.some(option => option.value === current) ? options : [{ value: '', label: 'Choose…', disabled: true }, ...options]}
          onChange={next => {
            const option = control.options.find(candidate => String(candidate.value) === next);
            if (option) void commit(option.value);
          }} />
      );
      break;
    }
    case 'number':
      field = (
        <NumericInput label={setting.label} hideLabel value={typeof value === 'number' ? value : null} min={control.min} max={control.max}
          precision={control.step && control.step < 1 ? 2 : 0} unit={control.unit}
          onCommit={next => { if (next !== null) void commit(next); }} />
      );
      break;
    case 'text':
      field = (
        <TextInput label={setting.label} hideLabel value={typeof value === 'string' ? value : ''} maxLength={control.maxLength}
          placeholder={control.placeholder} error={error} onChange={() => undefined} onCommit={next => void commit(next.trim())} />
      );
      break;
    case 'time':
      field = (
        <input aria-labelledby={labelId} className="dp-input" type="time" value={typeof value === 'string' ? value : ''}
          onChange={event => { if (event.target.value) void commit(event.target.value); }} style={{ maxWidth: 140 }} />
      );
      break;
    case 'panel':
      field = (
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => {
          if (onOpenPanel) onOpenPanel(setting);
          else openSettingsTarget({ category: setting.category, ...(setting.module !== 'app' && setting.category === 'module_settings' ? { module: setting.module } : {}), settingId: setting.id });
        }}>
          Open <ExternalLink size={13} aria-hidden="true" />
        </button>
      );
      break;
  }

  return (
    <div ref={rowRef} className={`dp-setting-row${highlighted ? ' highlighted' : ''}${compact ? ' compact' : ''}`} data-setting-id={setting.id}>
      <div className="dp-setting-text">
        <span id={labelId} className="dp-setting-label">{setting.label}</span>
        <span className={compact ? 'visually-hidden' : 'dp-setting-description'}>{setting.description}</span>
        {showScope && <span className="dp-setting-scope">{SETTING_SCOPE_LABELS[setting.scope]}</span>}
        {error && control.kind !== 'text' && <span className="dp-field-error" role="alert">{error}</span>}
      </div>
      <div className="dp-setting-field">{field}</div>
    </div>
  );
};

export const SettingList: React.FC<{
  settings: readonly SettingDefinition[];
  highlightedId?: string;
  showScope?: boolean;
  onOpenPanel?: (setting: SettingDefinition) => void;
}> = ({ settings, highlightedId, showScope, onOpenPanel }) => (
  <div className="dp-setting-list">
    {settings.map(setting => (
      <SettingControl key={setting.id} setting={setting} highlighted={setting.id === highlightedId} showScope={showScope} onOpenPanel={onOpenPanel} />
    ))}
  </div>
);
