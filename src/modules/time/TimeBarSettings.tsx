// Prompt 2.4.1A1 (OWNER-FIX-06): the Time Suite bar preferences for this device (registry setting time_suite.bar).
// Migration from 5.1.7: the bar used to show every timer and the next alarm whenever either existed. Those stay on by
// default; stopwatches and pinned alarms are new and also on, but nothing is pinned until the user pins it.

import React from 'react';
import { MAX_TIME_BAR_ITEMS, MIN_TIME_BAR_ITEMS, type TimeBarDensity, type TimeBarPrefs } from '../../core/alarmPins';
import { patchTimeBarPrefs, useAlarmPins } from '../../core/alarmPinStore';
import { ToggleSwitch } from '../../components/Common/Mobile';
import { IntegerInput } from '../../components/Common/Fields';

const SWITCHES: Array<{ key: keyof Pick<TimeBarPrefs, 'timers' | 'stopwatches' | 'pinnedAlarms' | 'nextAlarm' | 'showDetails'>; label: string; detail: string }> = [
  { key: 'timers', label: 'Timers', detail: 'Countdown timers that are running, or paused with time left.' },
  { key: 'stopwatches', label: 'Stopwatches', detail: 'Stopwatches that are running, or paused with time on them.' },
  { key: 'pinnedAlarms', label: 'Pinned alarms', detail: 'Alarms you pinned to the app top bar.' },
  { key: 'nextAlarm', label: 'Next alarm, automatically', detail: 'The next alarm to ring, pinned or not. Turn off to see only what you pinned.' },
  { key: 'showDetails', label: 'Labels and time left', detail: 'Off keeps only the times and buttons.' },
];

export const TimeBarSettings: React.FC = () => {
  const { timeBar } = useAlarmPins();
  return (
    <section className="dp-stack dp-card" style={{ gap: 10, padding: 12 }} data-setting-id="time_suite.bar" aria-labelledby="dp-time-bar-settings-title">
      <div className="dp-stack" style={{ gap: 2 }}>
        <h4 id="dp-time-bar-settings-title" style={{ margin: 0 }}>Time Suite bar on this device</h4>
        <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
          The bar appears at the top of the app only while it has something to show. A ringing alarm is always shown.
        </span>
      </div>
      {SWITCHES.map((item) => (
        <div key={item.key} className="dp-between dp-switch-row">
          <span className="dp-stack" style={{ gap: 2 }}>
            <span>{item.label}</span>
            <span className="dp-muted" style={{ fontSize: '0.78rem' }}>{item.detail}</span>
          </span>
          <ToggleSwitch
            checked={timeBar[item.key]}
            label={`Time Suite bar: ${item.label}`}
            hideLabel
            onChange={(value) => void patchTimeBarPrefs({ [item.key]: value })}
          />
        </div>
      ))}
      <div className="dp-grid-3" style={{ gap: 10 }}>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-field-label">Layout</span>
          <select
            className="dp-select"
            aria-label="Time Suite bar layout"
            value={timeBar.density}
            onChange={(event) => void patchTimeBarPrefs({ density: event.target.value as TimeBarDensity })}
          >
            <option value="auto">Automatic (compact on phones)</option>
            <option value="compact">Compact</option>
            <option value="expanded">Expanded</option>
          </select>
        </label>
        <IntegerInput
          label="Items before More"
          min={MIN_TIME_BAR_ITEMS}
          max={MAX_TIME_BAR_ITEMS}
          value={timeBar.maxVisible}
          onCommit={(next) => { if (next !== null) void patchTimeBarPrefs({ maxVisible: next }); }}
        />
      </div>
      {timeBar.hiddenItemIds.length > 0 && (
        <div className="dp-between" style={{ gap: 10 }}>
          <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
            {timeBar.hiddenItemIds.length} timer{timeBar.hiddenItemIds.length === 1 ? '' : 's'} or stopwatch{timeBar.hiddenItemIds.length === 1 ? '' : 'es'} hidden from the bar.
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => void patchTimeBarPrefs({ hiddenItemIds: [] })}>
            Show all again
          </button>
        </div>
      )}
    </section>
  );
};
