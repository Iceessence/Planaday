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
      // Panels own several distinct fields. Use clean defaults, never values from the active profile.
      const clock = defaults.clockConfig!;
      const music = defaults.musicConfig!;
      const notification = defaults.notificationPrefs!;
      const sync = defaults.syncPolicy!;
      switch (setting.id) {
        case 'time_suite.clock':
          lines.push(
            `In Clock, the Size slider runs from 100 to 240 px. A new clock starts at ${clock.sizePx} px with Traditional Analog and Seconds on. The 12H or 24H button also changes the app’s time format.`,
            `Choose 123 Arabic (default), XII Roman, Dots or Minimal Ticks under Clock numerals. Choose Solid Ring (default), Double Ring or Borderless under Clock border. The initial accent is ${clock.accentColor} and the background is ${clock.bgColor}.`,
            'Change the same controls to return to these values. A scheduled workspace change can select a different clock design.');
          break;
        case 'music.audio':
          lines.push(
            `In Music → Offline, Storage Cap limits downloads to 128 to 65536 MB. The default is ${music.maxOfflineStorageMb} MB. Check free device space as well. Wi-Fi-only downloads starts on. Both streaming and downloads initially use original quality.`,
            `Crossfade blends adjacent tracks over 0 to 12 seconds. The default is ${music.crossfadeSec} seconds, which turns blending off. Pure Audio bypasses this setting. A playback engine without crossfade support leaves it inactive.`,
            'Gapless playback starts on. The equalizer starts off with a flat preset. Adjust a band from −12 to +12 dB or Preamp from −12 to +6 dB. Choose Reset to flat to clear the band adjustments.',
            'The mini player starts at the bottom. The library starts in a grid sorted by title in ascending order, then artist. Saved views and automatic download lists start empty.',
            'Shuffle starts in no-repeat mode with duplicate exclusion on. Smart playlist refresh starts in reactive mode with duplicate exclusion off. Rating sync to Navidrome starts off. Scrobbling starts on for Navidrome and off for Last.fm and ListenBrainz. A configured service and connection are required to send plays.');
          break;
        case 'time_suite.notifications':
          lines.push(
            `Notifications, sound, vibration and system push start on. Device permission still applies. Volume starts at ${notification.volume} on a 0 to 100 scale. Quiet hours start off with a saved window of ${notification.quietHoursStart} to ${notification.quietHoursEnd}.`,
            `Event alerts start ${notification.eventLeadMinutes} minutes before the event (0 to 180). The stopwatch interval starts at ${notification.stopwatchIntervalMin} minutes (0 to 240). Quick add starts at ${notification.timerQuickAddSec} seconds (5 to 3600).`,
            'Persistent timer and stopwatch notifications start on and the persistent clock starts off. Timer notifications initially show individual timers, progress and a live counter. They can appear on the lock screen. Review privacy before using recognizable titles.');
          break;
        case 'sync.policy':
          lines.push(
            `Smart sync waits for inactivity. The initial wait is ${sync.inactivityDelaySec} seconds (3 to 60) and the postponement cap is ${sync.maxDelaySec} seconds (30 to 600). Scheduled sync starts at ${sync.scheduledIntervalMin} minutes (5 to 120).`,
            'Wi-Fi only and charging only start off. If you enable them, check the connection and power source before troubleshooting a delayed sync. A policy cannot connect an unconfigured server.');
          break;
        case 'diary.panel':
          lines.push('The initial rating scale runs from 1 to 10 in steps of 1. Check the minimum, maximum and step together when changing how you rate a day. Custom moods and prompts are separate from the text of an entry.');
          break;
        case 'navigation.bottomBar':
          lines.push('The initial phone bar has one row of four icons, normal size, with labels and a More button. If a destination is missing, look in More and check Navigation before rearranging the bar.');
          break;
      }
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
