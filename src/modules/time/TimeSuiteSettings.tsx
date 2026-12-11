// Prompt 2.4 (UX-24-E1): Clock & Alarms settings (alert sound and volume, timer and stopwatch defaults, alarm
// defaults, notification behavior), moved out of the Clock & Alarms screen into its Settings page (formerly the in-tab
// drawer). Same stored values. Editing one alarm's time or sound stays in the alarm editor.

import React, { useMemo } from 'react';
import { useApp } from '../../core/AppContext';
import { DEFAULT_MODULE_PREFS } from '../../core/db';
import { alarmVolumePercent, MAX_ALARM_RAMP_SECONDS } from '../../core/alarmVolume';
import { audioEngine } from '../../core/audio';
import { IntegerInput } from '../../components/Common/Fields';
import type { ChimeStyle, ChronometerNotificationAction, ModuleCustomizationPrefs } from '../../core/types';
import { TimeBarSettings } from './TimeBarSettings';
import { settingsForModule } from '../../core/registry/settingsRegistry';
import { SettingList } from '../../components/Settings/center/SettingControl';

const alarmExpirySettings = settingsForModule('time_suite').filter(setting =>
  setting.id === 'time_suite.alarm.ringingLimit' || setting.id === 'time_suite.alarm.autoSnoozeOnExpiry');

const CHRONO_ACTION_OPTIONS: Array<{ id: ChronometerNotificationAction; label: string }> = [
  { id: 'pause_resume', label: 'Pause / Resume' },
  { id: 'stop', label: 'Stop' },
  { id: 'reset', label: 'Reset' },
  { id: 'lap', label: 'Record Lap' },
  { id: 'add_1m', label: '+1 min' },
  { id: 'sub_1m', label: '-1 min' },
  { id: 'restart', label: 'Restart' },
  { id: 'open', label: 'Open Timer/Task' },
];

export default function TimeSuiteSettings(): React.ReactElement {
  const { settings, patchSettings } = useApp();
  const mp = useMemo<ModuleCustomizationPrefs>(() => ({ ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) }), [settings.modulePrefs]);
  const patchModulePrefs = (patch: Partial<ModuleCustomizationPrefs>) => {
    void patchSettings({ modulePrefs: { ...mp, ...patch } });
  };
  return (
    <div className="dp-stack dp-module-settings-panel" style={{ gap: 10 }}>
      <TimeBarSettings />
      <div className="dp-grid-3" style={{ gap: 8, fontSize: '0.83rem' }}>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Default Alert Chime</span>
          <select
            className="dp-select"
            value={settings.notificationPrefs.chimeStyle}
            onChange={(e) =>
              void patchSettings({
                notificationPrefs: { ...settings.notificationPrefs, chimeStyle: e.target.value as ChimeStyle },
              })
            }
          >
            <option value="bell">🔔 Classic Bell</option>
            <option value="soft">🌿 Soft Chime</option>
            <option value="marimba">🎵 Warm Marimba</option>
            <option value="classic_alarm">⏰ Classic Alarm</option>
            <option value="woodblock">🪵 Woodblock</option>
            <option value="bright">✨ Bright Triple</option>
          </select>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Default Alert Volume ({settings.notificationPrefs.volume}%)</span>
          <div className="dp-row" style={{ gap: 6 }}>
            <input
              type="range"
              min={0}
              max={100}
              style={{ flex: 1 }}
              value={settings.notificationPrefs.volume}
              onChange={(e) =>
                void patchSettings({
                  notificationPrefs: { ...settings.notificationPrefs, volume: Number(e.target.value) },
                })
              }
            />
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() =>
                audioEngine.playChime(settings.notificationPrefs.chimeStyle, alarmVolumePercent(settings.notificationPrefs.volume, 75) / 100)
              }
            >
              ▶ Test
            </button>
          </div>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Clock Format &amp; Stopwatch Chime</span>
          <div className="dp-row" style={{ gap: 6 }}>
            <select
              className="dp-select"
              style={{ width: 'auto' }}
              value={settings.timeFormat}
              onChange={(e) => void patchSettings({ timeFormat: e.target.value as '12h' | '24h' })}
            >
              <option value="12h">12h</option>
              <option value="24h">24h</option>
            </select>
            <div style={{ width: 120 }}>
              <IntegerInput
                label="Stopwatch milestone interval minutes"
                hideLabel
                min={0}
                max={120}
                unit="min"
                value={settings.notificationPrefs.stopwatchIntervalMin}
                onCommit={(next) => {
                  if (next !== null) {
                    void patchSettings({
                      notificationPrefs: { ...settings.notificationPrefs, stopwatchIntervalMin: next },
                    });
                  }
                }}
              />
            </div>
          </div>
        </label>
      </div>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.82rem' }}>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={settings.notificationPrefs.notifyAlarms}
            onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, notifyAlarms: e.target.checked } })}
          />
          <span>Notify Alarms</span>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={settings.notificationPrefs.notifyTimers}
            onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, notifyTimers: e.target.checked } })}
          />
          <span>Notify Timers</span>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={settings.notificationPrefs.notifyStopwatch}
            onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, notifyStopwatch: e.target.checked } })}
          />
          <span>Stopwatch Milestones</span>
        </label>
      </div>
      {/* Live Silent Lock-Screen / Ongoing Status Notification Toggles */}
      <div className="dp-stack" style={{ gap: 6, marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--dp-border)', fontSize: '0.82rem' }}>
        <strong>Live Silent Lock-Screen Status Notifications</strong>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12 }}>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(settings.notificationPrefs.persistentClockNotification)}
              onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentClockNotification: e.target.checked } })}
            />
            <span>🕒 Pin Current Time</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.notificationPrefs.persistentStopwatchNotification !== false}
              onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentStopwatchNotification: e.target.checked } })}
            />
            <span>⏱️ Pin Active Stopwatch</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.notificationPrefs.persistentTimerNotification !== false}
              onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentTimerNotification: e.target.checked } })}
            />
            <span>⏲️ Pin Running Timers</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(settings.notificationPrefs.persistentUpcomingAlarmNotification)}
              onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentUpcomingAlarmNotification: e.target.checked } })}
            />
            <span>⏰ Upcoming Alarms Overview Notification</span>
          </label>
        </div>
        <SettingList settings={alarmExpirySettings} showScope={false} />
        {/* Prompt 2.4-F1: Rolling upcoming alarms overview & independent pre-alarm reminder settings */}
        <div className="dp-stack" style={{ gap: 8, padding: '8px 10px', borderRadius: 8, background: 'var(--dp-surface-2)' }}>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
            <div style={{ width: 170 }}>
              <IntegerInput
                label="Upcoming alarm window"
                min={1}
                max={48}
                unit="hours"
                value={settings.notificationPrefs.upcomingAlarmWindowHours ?? 12}
                onCommit={(v) => {
                  if (v !== null) {
                    void patchSettings({
                      notificationPrefs: { ...settings.notificationPrefs, upcomingAlarmWindowHours: v },
                    });
                  }
                }}
              />
            </div>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Android Overview Grouping</span>
              <select
                aria-label="Android upcoming alarm notification grouping"
                className="dp-select"
                style={{ width: 'auto' }}
                value={settings.notificationPrefs.upcomingAlarmGroupMode ?? 'grouped'}
                onChange={(e) =>
                  void patchSettings({
                    notificationPrefs: {
                      ...settings.notificationPrefs,
                      upcomingAlarmGroupMode: e.target.value as 'grouped' | 'summary_only',
                    },
                  })
                }
              >
                <option value="grouped">Grouped summary + individual alarms</option>
                <option value="summary_only">Summary notification only</option>
              </select>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer', paddingBottom: 6 }}>
              <input
                type="checkbox"
                checked={settings.notificationPrefs.upcomingAlarmShowActions !== false}
                onChange={(e) =>
                  void patchSettings({
                    notificationPrefs: { ...settings.notificationPrefs, upcomingAlarmShowActions: e.target.checked },
                  })
                }
              />
              <span>Show &ldquo;Skip this one&rdquo; action (Android)</span>
            </label>
          </div>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', paddingTop: 6, borderTop: '1px dashed var(--dp-border)' }}>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer', paddingBottom: 6 }}>
              <input
                type="checkbox"
                checked={Boolean(settings.notificationPrefs.alarmAdvanceReminderEnabled)}
                onChange={(e) =>
                  void patchSettings({
                    notificationPrefs: { ...settings.notificationPrefs, alarmAdvanceReminderEnabled: e.target.checked },
                  })
                }
              />
              <span>Pre-alarm advance reminder (separate from rolling overview)</span>
            </label>
            {Boolean(settings.notificationPrefs.alarmAdvanceReminderEnabled) && (
              <div style={{ width: 160 }}>
                <IntegerInput
                  label="Advance reminder lead"
                  min={1}
                  max={120}
                  unit="min"
                  value={settings.notificationPrefs.alarmAdvanceReminderMin ?? 15}
                  onCommit={(v) => {
                    if (v !== null) {
                      void patchSettings({
                        notificationPrefs: { ...settings.notificationPrefs, alarmAdvanceReminderMin: v },
                      });
                    }
                  }}
                />
              </div>
            )}
          </div>
          <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
            Silent informational alerts — never plays alarm sound. Pre-alarm reminders cancel automatically when an alarm rings, snoozes, skips, or is dismissed. Android supports native per-occurrence &ldquo;Skip this one&rdquo; notification buttons; on Windows/web, manage and skip upcoming alarms from the in-app Upcoming Alarms view. Lock-screen label privacy follows Notification Categories → Alarms.
          </span>
        </div>
      </div>
      {/* Timer, Stopwatch & Alarm Behavior Customizations */}
      <div className="dp-stack" style={{ gap: 8, marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--dp-border)', fontSize: '0.82rem' }}>
        <strong>Timer, Stopwatch &amp; Alarm Customizations</strong>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12 }}>
          <label className="dp-row" style={{ gap: 5 }}>
            <span className="dp-muted">Stopwatch Precision:</span>
            <select
              aria-label="Stopwatch display precision"
              className="dp-select"
              style={{ width: 'auto' }}
              value={mp.stopwatchPrecision}
              onChange={(e) => patchModulePrefs({ stopwatchPrecision: e.target.value as ModuleCustomizationPrefs['stopwatchPrecision'] })}
            >
              <option value="milliseconds">0.001s (Milliseconds)</option>
              <option value="centiseconds">0.01s (Centiseconds)</option>
              <option value="seconds">1s (Whole Seconds)</option>
            </select>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mp.stopwatchHighlightExtremes}
              onChange={(e) => patchModulePrefs({ stopwatchHighlightExtremes: e.target.checked })}
            />
            <span>Highlight Fastest &amp; Slowest Laps</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mp.defaultTimerAutoRepeat}
              onChange={(e) => patchModulePrefs({ defaultTimerAutoRepeat: e.target.checked })}
            />
            <span>Auto-Repeat Finished Countdowns</span>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mp.showNextAlarmCountdown}
              onChange={(e) => patchModulePrefs({ showNextAlarmCountdown: e.target.checked })}
            />
            <span>Show Next Alarm Countdown Banner</span>
          </label>
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12 }}>
          <label className="dp-row" style={{ gap: 5 }}>
            <span className="dp-muted">Default Alarm Style:</span>
            <select
              aria-label="Default alarm style"
              className="dp-select"
              style={{ width: 'auto' }}
              value={mp.defaultAlarmProfile}
              onChange={(e) => {
                const next = e.target.value as ModuleCustomizationPrefs['defaultAlarmProfile'];
                patchModulePrefs({ defaultAlarmProfile: next });
              }}
            >
              <option value="gentle">Gentle (Sunrise Harp)</option>
              <option value="persistent">Persistent (Classic Bell)</option>
              <option value="urgent">Urgent (Urgent Siren)</option>
            </select>
          </label>
          <div style={{ width: 148 }}>
            <IntegerInput
              label="Default Snooze"
              min={1}
              max={60}
              unit="min"
              value={mp.defaultAlarmSnoozeMin}
              onCommit={(v) => { if (v !== null) patchModulePrefs({ defaultAlarmSnoozeMin: v }); }}
            />
          </div>
          <div style={{ width: 158 }}>
            <IntegerInput
              label="Default Ramp"
              min={0}
              max={MAX_ALARM_RAMP_SECONDS}
              unit="sec"
              value={mp.defaultAlarmRampSec}
              onCommit={(v) => { if (v !== null) patchModulePrefs({ defaultAlarmRampSec: v }); }}
            />
          </div>
        </div>
        <div className="dp-stack" style={{ gap: 6, marginTop: 4 }}>
          <span className="dp-muted">Lock-Screen Notification Buttons (up to 3 per Android notification):</span>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <strong>Timers:</strong>
            {CHRONO_ACTION_OPTIONS.filter((a) => a.id !== 'lap').map((opt) => {
              const cur = settings.notificationPrefs.timerNotificationActions ?? ['pause_resume', 'add_1m', 'stop'];
              const active = cur.includes(opt.id);
              return (
                <button
                  key={`ta-${opt.id}`}
                  type="button"
                  className={`dp-chip ${active ? 'active' : ''}`}
                  onClick={() => {
                    const next = active ? cur.filter((x) => x !== opt.id) : [...cur, opt.id].slice(-3);
                    void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, timerNotificationActions: next.length ? next : ['pause_resume'] } });
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <strong>Stopwatches:</strong>
            {CHRONO_ACTION_OPTIONS.filter((a) => a.id !== 'add_1m' && a.id !== 'sub_1m').map((opt) => {
              const cur = settings.notificationPrefs.stopwatchNotificationActions ?? ['pause_resume', 'lap', 'reset'];
              const active = cur.includes(opt.id);
              return (
                <button
                  key={`sa-${opt.id}`}
                  type="button"
                  className={`dp-chip ${active ? 'active' : ''}`}
                  onClick={() => {
                    const next = active ? cur.filter((x) => x !== opt.id) : [...cur, opt.id].slice(-3);
                    void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, stopwatchNotificationActions: next.length ? next : ['pause_resume'] } });
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
