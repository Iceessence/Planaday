// Prompt 2.4 (UX-24-E1): Today's settings, moved out of Today's content into its Settings page. The same values as
// before; this was the "Today Spread Settings" drawer.

import React, { useMemo, useState } from 'react';
import { useApp } from '../../../core/AppContext';
import { createId, DEFAULT_MODULE_PREFS } from '../../../core/db';
import type { DailyNoteSectionDef, ItemTitleClickAction, ModuleCustomizationPrefs, PaperMaterial } from '../../../core/types';

export default function TodaySettings(): React.ReactElement {
  const { settings, patchSettings, pushToast } = useApp();
  const mp = useMemo<ModuleCustomizationPrefs>(() => ({ ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) }), [settings.modulePrefs]);
  const patchModulePrefs = (patch: Partial<ModuleCustomizationPrefs>) => {
    void patchSettings({ modulePrefs: { ...mp, ...patch } });
  };
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [newSectionEmoji, setNewSectionEmoji] = useState('📝');
  const [newSectionSched, setNewSectionSched] = useState<DailyNoteSectionDef['schedule']>('daily');
  const maxFavs = settings.maxFavorites;
  const upcomingHorizonDays = settings.todayUpcomingDays ?? 14;
  return (
    <div className="dp-stack dp-module-settings-panel" style={{ gap: 10 }}>
      <div className="dp-grid-3" style={{ gap: 8, fontSize: '0.83rem' }}>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Paper Surface (Today)</span>
          <select
            className="dp-select"
            value={settings.spreadPaperOverrides?.today ?? settings.paperMaterial}
            onChange={(e) =>
              void patchSettings({
                spreadPaperOverrides: { ...(settings.spreadPaperOverrides ?? {}), today: e.target.value as PaperMaterial },
              })
            }
          >
            <option value="plain">Plain Stationery</option>
            <option value="dot">Dot Grid</option>
            <option value="lined">Lined Journal</option>
            <option value="grid">Graph Grid</option>
            <option value="cornell">Cornell</option>
          </select>
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Daily Planned Capacity ({settings.dailyCapacityHours}h)</span>
          <input
            type="range"
            min={2}
            max={16}
            value={settings.dailyCapacityHours}
            onChange={(e) => void patchSettings({ dailyCapacityHours: Number(e.target.value) })}
          />
        </label>
        <label className="dp-stack" style={{ gap: 4 }}>
          <span className="dp-muted">Night-Owl Day Boundary</span>
          <select
            className="dp-select"
            value={settings.dayBoundaryHour}
            onChange={(e) => void patchSettings({ dayBoundaryHour: Number(e.target.value) })}
          >
            {[0, 1, 2, 3, 4, 5, 6].map((h) => (
              <option key={h} value={h}>
                {h === 0 ? 'Midnight (12:00 AM)' : `${h}:00 AM`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.83rem' }}>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={settings.openBookLayout}
            onChange={(e) => void patchSettings({ openBookLayout: e.target.checked })}
          />
          <span>Open-Book 2-Page Spread</span>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={settings.weatherEnabled}
            onChange={(e) => void patchSettings({ weatherEnabled: e.target.checked })}
          />
          <span>Show Weather Strip</span>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={settings.showFactsWidget}
            onChange={(e) => void patchSettings({ showFactsWidget: e.target.checked })}
          />
          <span>Show Daily Facts Card</span>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <span className="dp-muted">Weather Unit:</span>
          <select
            className="dp-select"
            style={{ width: 'auto', padding: '2px 6px' }}
            value={settings.weatherUnit}
            onChange={(e) => void patchSettings({ weatherUnit: e.target.value as 'F' | 'C' })}
          >
            <option value="F">°F</option>
            <option value="C">°C</option>
          </select>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <span className="dp-muted">Upcoming Lookahead:</span>
          <select
            className="dp-select"
            style={{ width: 'auto', padding: '2px 6px' }}
            value={upcomingHorizonDays}
            onChange={(e) => void patchSettings({ todayUpcomingDays: Number(e.target.value) || 14 })}
          >
            <option value={3}>3 days</option>
            <option value={7}>7 days</option>
            <option value={14}>14 days</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <span className="dp-muted">Max Favorites:</span>
          <select
            className="dp-select"
            style={{ width: 'auto', padding: '2px 6px' }}
            value={maxFavs === null || maxFavs === undefined ? 'unlimited' : String(maxFavs)}
            onChange={(e) => void patchSettings({ maxFavorites: e.target.value === 'unlimited' ? null : Number(e.target.value) })}
          >
            <option value="unlimited">Unlimited</option>
            <option value="3">3</option>
            <option value="5">5</option>
            <option value="10">10</option>
          </select>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <input
            type="checkbox"
            checked={Boolean(settings.todayCompactMode)}
            onChange={(e) => void patchSettings({ todayCompactMode: e.target.checked })}
          />
          <span>Compact Mode</span>
        </label>
        <label className="dp-row" style={{ gap: 5 }}>
          <span className="dp-muted">Clicking task title:</span>
          <select
            aria-label="Today task title click behavior"
            className="dp-select"
            style={{ width: 'auto', padding: '2px 6px' }}
            value={mp.taskTitleClickAction}
            onChange={(e) => patchModulePrefs({ taskTitleClickAction: e.target.value as ItemTitleClickAction })}
          >
            <option value="edit_title">Edit title inline</option>
            <option value="open_details">Open details</option>
            <option value="toggle_done">Check off</option>
          </select>
        </label>
      </div>

      {/* Today Spread Section Visibility Toggles */}
      <div className="dp-stack" style={{ gap: 6, marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--dp-border)', fontSize: '0.82rem' }}>
        <strong>Show / Hide Today Spread Sections</strong>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
          {(
            [
              ['todayShowQuickAdd', 'Quick-Add Bar'],
              ['todayShowKpis', 'KPI Summary Cards'],
              ['todayShowFreeTime', 'Free Time Finder'],
              ['todayShowTop3', 'Top Priorities'],
              ['todayShowChecklist', 'Daily Checklist'],
              ['todayShowNotes', 'Daily Notes'],
              ['todayShowTonight', 'Tonight Section'],
              ['todayShowGratitude', 'Gratitude Section'],
              ['todayShowFacts', 'Daily Facts'],
            ] as Array<[keyof ModuleCustomizationPrefs, string]>
          ).map(([key, label]) => (
            <label key={key} className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(mp[key])}
                onChange={(e) => {
                  const checked = e.target.checked;
                  patchModulePrefs({ [key]: checked } as Partial<ModuleCustomizationPrefs>);
                  if (key === 'todayShowFacts') {
                    void patchSettings({ showFactsWidget: checked });
                  }
                }}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Manage Unlimited Custom Daily Note Sections (Section 11.1) */}
      <div className="dp-stack" style={{ gap: 6, marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--dp-border)', fontSize: '0.82rem' }}>
        <strong>Custom Daily Note Sections ({(settings.customDailyNoteSections ?? []).length})</strong>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {(settings.customDailyNoteSections ?? []).map((sec) => (
            <span key={sec.id} className="dp-pill" style={{ gap: 5 }}>
              <input
                type="checkbox"
                checked={sec.visible}
                onChange={() =>
                  void patchSettings({
                    customDailyNoteSections: (settings.customDailyNoteSections ?? []).map((s) =>
                      s.id === sec.id ? { ...s, visible: !s.visible } : s
                    ),
                  })
                }
              />
              <span>{sec.emoji} {sec.title} ({sec.schedule})</span>
              <button
                type="button"
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--dp-danger)' }}
                onClick={() =>
                  void patchSettings({
                    customDailyNoteSections: (settings.customDailyNoteSections ?? []).filter((s) => s.id !== sec.id),
                  })
                }
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <input className="dp-input" style={{ width: 44 }} value={newSectionEmoji} onChange={(e) => setNewSectionEmoji(e.target.value)} aria-label="Section emoji" />
          <input className="dp-input" style={{ flex: 1, minWidth: 150 }} placeholder="Add custom daily note section (e.g., Lab Prep, Evening Reflection)…" value={newSectionTitle} onChange={(e) => setNewSectionTitle(e.target.value)} />
          <select className="dp-select" style={{ width: 'auto' }} value={newSectionSched} onChange={(e) => setNewSectionSched(e.target.value as DailyNoteSectionDef['schedule'])}>
            <option value="daily">Every Day</option>
            <option value="weekdays">Weekdays Only</option>
            <option value="weekends">Weekends Only</option>
          </select>
          <button
            type="button"
            className="dp-btn dp-btn-primary dp-btn-sm"
            onClick={() => {
              if (!newSectionTitle.trim()) return;
              void patchSettings({
                customDailyNoteSections: [
                  ...(settings.customDailyNoteSections ?? []),
                  { id: createId('dsec'), title: newSectionTitle.trim(), emoji: newSectionEmoji || '📝', visible: true, schedule: newSectionSched },
                ],
              });
              setNewSectionTitle('');
              pushToast('Added custom daily note section!');
            }}
          >
            + Add Section
          </button>
        </div>
      </div>
    </div>
  );
}
