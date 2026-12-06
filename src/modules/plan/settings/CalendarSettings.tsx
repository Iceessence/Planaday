// Prompt 2.4 (UX-24-E1): Calendar settings (event defaults, time zones, display, grid, text scaling, overlap rules,
// visible hours and calendars), moved out of the Calendar screen into its Settings page. These were the two in-tab
// drawers; the values are the same. Per-event sound, lead time and time zone stay in the event editor.

import React, { useState } from 'react';
import { useApp } from '../../../core/AppContext';
import { createId, DEFAULT_MUSIC_CONFIG } from '../../../core/db';
import { COMMON_TIMEZONES } from '../../../core/temporal';
import { IntegerInput } from '../../../components/Common/Fields';
import { ListeningStatsSummary } from '../../../components/Common/MusicWidget';
import type { CalendarLayerDef, CalendarViewPrefs } from '../../../core/types';

const ZOOM_STEPS = [1, 2, 5, 10, 15, 20, 30, 45, 60, 120, 180, 240] as const;

const FALLBACK_PREFS: CalendarViewPrefs = {
  intervalMin: 15, majorGridIntervalMin: 60, showMajorGrid: true, showMinorGrid: true, gridThicknessPx: 1,
  majorLineColor: '#b7a995', minorLineColor: '#dfd5c6', gridOpacity: 0.75, gridLineStyle: 'solid', timeLabelEveryMin: 60,
  adaptiveText: true, minFontPx: 10, maxFontPx: 14, visibleStartHour: 0, visibleEndHour: 24, overlapPolicy: 'side_by_side',
  dayMinWidthPx: 145, verticalScrollMode: 'full_page', horizontalScrollMode: 'scroll', compactHeader: false,
  defaultEventDurationMin: 60, showWeekNumbers: false, showTaskPills: true, showChorePills: true,
};
const FALLBACK_CALENDARS: CalendarLayerDef[] = [
  { id: 'cal_personal', name: 'Personal', emoji: '🌿', color: '#4f7a65', visible: true },
  { id: 'cal_work', name: 'Work', emoji: '💼', color: '#3b6ea5', visible: true },
  { id: 'cal_lab', name: 'Laboratory', emoji: '🧪', color: '#2f7a78', visible: true },
  { id: 'cal_family', name: 'Family', emoji: '🏡', color: '#c96f53', visible: true },
  { id: 'cal_tasks', name: 'Tasks & Chores', emoji: '✅', color: '#a97434', visible: true },
];

export default function CalendarSettings(): React.ReactElement {
  const { settings, patchSettings, pushToast, logicalToday } = useApp();
  const calPrefs: CalendarViewPrefs = settings.calendarPrefs ?? FALLBACK_PREFS;
  const updateCalPrefs = (patch: Partial<CalendarViewPrefs>) => {
    void patchSettings({ calendarPrefs: { ...calPrefs, ...patch } });
  };
  const verticalScrollMode = calPrefs.verticalScrollMode ?? 'full_page';
  const horizontalScrollMode = calPrefs.horizontalScrollMode ?? 'scroll';
  const compactHeader = Boolean(calPrefs.compactHeader);
  const defaultEventDurationMin = calPrefs.defaultEventDurationMin ?? 60;
  const showWeekNumbers = Boolean(calPrefs.showWeekNumbers);
  const showTaskPills = calPrefs.showTaskPills !== false;
  const showChorePills = calPrefs.showChorePills !== false;
  const visibleStartHour = calPrefs.visibleStartHour;
  const visibleEndHour = calPrefs.visibleEndHour;
  const calendars: CalendarLayerDef[] = settings.calendars ?? FALLBACK_CALENDARS;
  const gridStepMin = Math.max(1, Math.min(240, calPrefs.intervalMin || 15));
  const setGridStepMin = (next: number) => updateCalPrefs({ intervalMin: Math.max(1, Math.min(240, next)) });
  const [newCalName, setNewCalName] = useState('');
  const [newCalEmoji, setNewCalEmoji] = useState('📆');
  const [newCalColor, setNewCalColor] = useState('#6b5ca5');
  return (
    <div className="dp-stack dp-module-settings-panel" style={{ gap: 10 }}>
      <div className="dp-grid-3" style={{ gap: 8, fontSize: '0.83rem' }}>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Week Starts On</span>
          <select
            className="dp-select"
            value={settings.weekStartsOn}
            onChange={(e) => void patchSettings({ weekStartsOn: Number(e.target.value) as 0 | 1 })}
          >
            <option value={0}>Sunday</option>
            <option value={1}>Monday</option>
          </select>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Time Format</span>
          <select
            className="dp-select"
            value={settings.timeFormat}
            onChange={(e) => void patchSettings({ timeFormat: e.target.value as '12h' | '24h' })}
          >
            <option value="12h">12-Hour (AM/PM)</option>
            <option value="24h">24-Hour</option>
          </select>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Default Event Lead Time</span>
          <select
            className="dp-select"
            value={settings.notificationPrefs.eventLeadMinutes}
            onChange={(e) =>
              void patchSettings({
                notificationPrefs: { ...settings.notificationPrefs, eventLeadMinutes: Number(e.target.value) },
              })
            }
          >
            <option value={0}>At start time</option>
            <option value={5}>5 min before</option>
            <option value={10}>10 min before</option>
            <option value={15}>15 min before</option>
            <option value={30}>30 min before</option>
            <option value={60}>1 hour before</option>
          </select>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Default Event Duration</span>
          <select
            aria-label="Default new event duration"
            className="dp-select"
            value={defaultEventDurationMin}
            onChange={(e) => updateCalPrefs({ defaultEventDurationMin: Number(e.target.value) || 60 })}
          >
            {[15, 30, 45, 60, 90, 120].map((m) => (
              <option key={m} value={m}>{m} min</option>
            ))}
          </select>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Vertical Scrolling</span>
          <select
            aria-label="Calendar vertical scroll mode"
            className="dp-select"
            value={verticalScrollMode}
            onChange={(e) => updateCalPrefs({ verticalScrollMode: e.target.value as 'full_page' | 'inner_scroll' })}
          >
            <option value="full_page">Full Calendar on Page (No Inner Vertical Scroll)</option>
            <option value="inner_scroll">Compact Inner Scroll Box (68vh)</option>
          </select>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Horizontal Columns</span>
          <select
            aria-label="Calendar horizontal scroll mode"
            className="dp-select"
            value={horizontalScrollMode}
            onChange={(e) => updateCalPrefs({ horizontalScrollMode: e.target.value as 'scroll' | 'fit' })}
          >
            <option value="scroll">Horizontal Scroll (Wide Columns)</option>
            <option value="fit">Fit All Columns to Screen Width</option>
          </select>
        </label>
      </div>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.83rem' }}>
        <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={compactHeader}
            onChange={(e) => updateCalPrefs({ compactHeader: e.target.checked })}
          />
          <span>Compact Header (hide templates/filters above calendar)</span>
        </label>
        <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showWeekNumbers}
            onChange={(e) => updateCalPrefs({ showWeekNumbers: e.target.checked })}
          />
          <span>Show ISO Week Numbers (Month)</span>
        </label>
        <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showTaskPills}
            onChange={(e) => updateCalPrefs({ showTaskPills: e.target.checked })}
          />
          <span>Show Task Badges on Days</span>
        </label>
        <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showChorePills}
            onChange={(e) => updateCalPrefs({ showChorePills: e.target.checked })}
          />
          <span>Show Chore Badges on Days</span>
        </label>
        <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={Boolean(settings.musicConfig?.showListeningInCalendar)}
            onChange={(e) =>
              void patchSettings({
                musicConfig: {
                  ...DEFAULT_MUSIC_CONFIG,
                  ...(settings.musicConfig ?? {}),
                  showListeningInCalendar: e.target.checked,
                },
              })
            }
          />
          <span>Show Music Listening History Layer (separate from scheduled events)</span>
        </label>
      </div>
      {settings.musicConfig?.showListeningInCalendar && (
        <div style={{ marginTop: 4 }}>
          <ListeningStatsSummary dateIso={logicalToday} days={1} label={`Listening (${logicalToday})`} />
        </div>
      )}
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.82rem' }}>
        <span className="dp-muted">Visible Hours Preset:</span>
        <button type="button" className={`dp-btn dp-btn-sm ${visibleStartHour === 0 && visibleEndHour === 24 ? 'dp-btn-primary' : ''}`} onClick={() => updateCalPrefs({ visibleStartHour: 0, visibleEndHour: 24 })}>
          Full 24h
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${visibleStartHour === 6 && visibleEndHour === 22 ? 'dp-btn-primary' : ''}`} onClick={() => updateCalPrefs({ visibleStartHour: 6, visibleEndHour: 22 })}>
          6 AM – 10 PM
        </button>
        <button type="button" className={`dp-btn dp-btn-sm ${visibleStartHour === 8 && visibleEndHour === 18 ? 'dp-btn-primary' : ''}`} onClick={() => updateCalPrefs({ visibleStartHour: 8, visibleEndHour: 18 })}>
          Workday (8 AM – 6 PM)
        </button>
      </div>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.83rem' }}>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={settings.notificationPrefs.notifyEvents}
            onChange={(e) =>
              void patchSettings({
                notificationPrefs: { ...settings.notificationPrefs, notifyEvents: e.target.checked },
              })
            }
          />
          <span>Notify for Upcoming Events (Global Default)</span>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <span className="dp-muted">Primary TZ:</span>
          <select
            className="dp-select"
            style={{ width: 'auto' }}
            value={settings.defaultTimeZone}
            onChange={(e) => void patchSettings({ defaultTimeZone: e.target.value })}
          >
            {COMMON_TIMEZONES.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <span className="dp-muted">Secondary TZ:</span>
          <select
            className="dp-select"
            style={{ width: 'auto' }}
            value={settings.secondaryTimeZone}
            onChange={(e) => void patchSettings({ secondaryTimeZone: e.target.value })}
          >
            {COMMON_TIMEZONES.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
        </label>
      </div>
              <hr className="dp-divider" />

      <div className="dp-stack" style={{ gap: 10, fontSize: '0.82rem' }}>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <label className="dp-row" style={{ gap: 4 }}>
            <span className="dp-muted">Interval:</span>
            <select
              className="dp-select"
              style={{ width: 'auto' }}
              value={gridStepMin}
              onChange={(e) => setGridStepMin(Number(e.target.value) || 15)}
            >
              {ZOOM_STEPS.map((step) => (
                <option key={step} value={step}>
                  {step < 60 ? `${step} min` : `${step / 60} hr`}
                </option>
              ))}
            </select>
          </label>
          <div style={{ width: 112 }}>
            <IntegerInput label="Custom (m)" min={1} max={240} value={gridStepMin} onCommit={(v) => { if (v !== null) setGridStepMin(v); }} />
          </div>
          <div className="dp-row" style={{ gap: 4, alignItems: 'flex-end' }}>
            <div style={{ width: 88 }}>
              <IntegerInput label="Start hour" min={0} max={23} value={visibleStartHour} onCommit={(v) => { if (v !== null) updateCalPrefs({ visibleStartHour: v }); }} />
            </div>
            <span style={{ paddingBottom: 10 }}>–</span>
            <div style={{ width: 88 }}>
              <IntegerInput label="End hour" min={1} max={24} value={visibleEndHour} onCommit={(v) => { if (v !== null) updateCalPrefs({ visibleEndHour: v }); }} />
            </div>
          </div>
          <label className="dp-row" style={{ gap: 4 }}>
            <span className="dp-muted">Overlap Policy:</span>
            <select
              className="dp-select"
              style={{ width: 'auto' }}
              value={calPrefs.overlapPolicy}
              onChange={(e) => {
                const pol = e.target.value as CalendarViewPrefs['overlapPolicy'];
                updateCalPrefs({ overlapPolicy: pol });
              }}
            >
              <option value="side_by_side">Side-by-Side</option>
              <option value="auto_resize">Auto-Resize</option>
              <option value="allow">Allow Overlap</option>
              <option value="warn">Warn on Conflict</option>
              <option value="prevent">Prevent Overlapping Events</option>
              <option value="stack">Stack Conflicting Items</option>
              <option value="condensed">Condensed Summaries</option>
            </select>
          </label>
        </div>

        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <label className="dp-row" style={{ gap: 4 }}>
            <input type="checkbox" checked={calPrefs.showMajorGrid} onChange={(e) => updateCalPrefs({ showMajorGrid: e.target.checked })} />
            <span>Major Grid</span>
          </label>
          <label className="dp-row" style={{ gap: 4 }}>
            <input type="checkbox" checked={calPrefs.showMinorGrid} onChange={(e) => updateCalPrefs({ showMinorGrid: e.target.checked })} />
            <span>Minor Grid ({gridStepMin}m)</span>
          </label>
          <select
            aria-label="Gridline style"
            className="dp-select"
            style={{ width: 'auto' }}
            value={calPrefs.gridLineStyle}
            onChange={(e) => updateCalPrefs({ gridLineStyle: e.target.value as 'solid' | 'dashed' })}
          >
            <option value="solid">Solid Lines</option>
            <option value="dashed">Dashed Lines</option>
          </select>
          <label className="dp-row" style={{ gap: 4 }}>
            <span className="dp-muted">Thickness:</span>
            <input type="range" min={1} max={3} value={calPrefs.gridThicknessPx} onChange={(e) => updateCalPrefs({ gridThicknessPx: Number(e.target.value) })} />
            <span>{calPrefs.gridThicknessPx}px</span>
          </label>
          <label className="dp-row" style={{ gap: 4 }}>
            <span className="dp-muted">Opacity:</span>
            <input type="range" min={20} max={100} value={Math.round(calPrefs.gridOpacity * 100)} onChange={(e) => updateCalPrefs({ gridOpacity: Number(e.target.value) / 100 })} />
          </label>
          <label className="dp-row" style={{ gap: 4 }}>
            <span className="dp-muted">Major Color:</span>
            <input type="color" value={calPrefs.majorLineColor} onChange={(e) => updateCalPrefs({ majorLineColor: e.target.value })} />
          </label>
          <label className="dp-row" style={{ gap: 4 }}>
            <input type="checkbox" checked={calPrefs.adaptiveText} onChange={(e) => updateCalPrefs({ adaptiveText: e.target.checked })} />
            <span>Adaptive Text ({calPrefs.minFontPx}–{calPrefs.maxFontPx}px)</span>
          </label>
          <label className="dp-row" style={{ gap: 4 }}>
            <span className="dp-muted">Day Width:</span>
            <input type="range" min={90} max={260} value={calPrefs.dayMinWidthPx} onChange={(e) => updateCalPrefs({ dayMinWidthPx: Number(e.target.value) })} />
            <span>{calPrefs.dayMinWidthPx}px</span>
          </label>
        </div>

        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <strong>Add Custom Calendar:</strong>
          <input className="dp-input" style={{ width: 44 }} value={newCalEmoji} onChange={(e) => setNewCalEmoji(e.target.value)} aria-label="Calendar emoji" />
          <input className="dp-input" style={{ flex: 1, minWidth: 140 }} placeholder="Calendar name (e.g., Lab QA, Spouse, Workouts)…" value={newCalName} onChange={(e) => setNewCalName(e.target.value)} />
          <input type="color" value={newCalColor} onChange={(e) => setNewCalColor(e.target.value)} aria-label="Calendar color" />
          <button
            type="button"
            className="dp-btn dp-btn-primary dp-btn-sm"
            onClick={() => {
              if (!newCalName.trim()) return;
              void patchSettings({
                calendars: [...calendars, { id: createId('cal'), name: newCalName.trim(), emoji: newCalEmoji || '📆', color: newCalColor, visible: true }],
              });
              setNewCalName('');
              pushToast('Added new calendar layer!');
            }}
          >
            + Add Calendar
          </button>
        </div>
      </div>
    </div>
  );
}
