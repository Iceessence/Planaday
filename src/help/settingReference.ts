import { CHORE_INTERVAL_MAX, CHORE_INTERVAL_UNITS } from '../core/recurrence';
import { createDefaultSettings } from '../core/db';
import { SETTINGS_REGISTRY, SETTING_SCOPE_LABELS, validateSettingValue, type SettingDefinition } from '../core/registry/settingsRegistry';

// Only read the built-in defaults. Never index a user's current values or a panel's stored configuration.
export function settingReference() {
  const defaults = createDefaultSettings();
  const definitions = new Map(SETTINGS_REGISTRY.map(s => [s.id, s]));
  return (setting: SettingDefinition) => {
    const { control, dependsOn = [] } = setting;
    const lines = [setting.description];
    if (control.kind !== 'panel') {
      const value = setting.read?.(defaults, { id: 'device-prefs' });
      if (validateSettingValue(setting, value)) throw new Error('Invalid Help default for ' + setting.id);
      const format = (v: unknown) => control.kind === 'select'
        ? control.options.find(o => o.value === v)!.label
        : typeof v === 'boolean' ? (v ? 'On' : 'Off') : String(v);
      const unit = control.kind === 'number' && control.unit ? ' ' + control.unit : '';
      let choices: string;
      switch (control.kind) {
        case 'toggle': choices = 'Choose On or Off.'; break;
        case 'select': choices = 'Choose from ' + control.options.map(o => o.label).join(', ') + '.'; break;
        case 'number': choices = 'Enter ' + control.min + ' to ' + control.max + unit + '.'; break;
        case 'text': choices = 'Enter up to ' + control.maxLength + ' characters, including at least one non-space character.'; break;
        case 'time': choices = 'Choose a time between 00:00 and 23:59.'; break;
      }
      if (['chores.defaults.recurrence','chores.defaults.snoozeValue','chores.defaults.recurrenceUnit','chores.defaults.snoozeUnit'].includes(setting.id)) {
        const ranges = CHORE_INTERVAL_UNITS.map(u => '1 to ' + CHORE_INTERVAL_MAX[u] + ' ' + u);
        choices = (control.kind === 'select' ? choices + ' ' : '') + 'Use whole numbers, ' + ranges.join(', ') +
          '. Changing the unit can reduce the saved amount to the new maximum. Check both values together.';
      }
      lines.push(choices + ' Default is ' + format(value) + unit + '.');
      lines.push('To restore this preference, set it back to the default above. The change is saved in the app settings on this installation. Record sync does not copy it to another device.');
    } else {
      lines.push(SETTING_SCOPE_LABELS[setting.scope] + '. Open the panel to review its controls.');
    }
    for (const id of dependsOn) {
      const dep = definitions.get(id);
      if (!dep) throw new Error('Unknown Help dependency ' + id);
      lines.push('Check ' + dep.label + ' first. This option depends on it.');
    }
    if (setting.permission === 'owner') lines.push('Sign in as the server owner to use this control.');
    return lines;
  };
}
