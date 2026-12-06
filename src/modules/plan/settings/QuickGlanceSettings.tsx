// Prompt 2.4 (UX-24-E1): which cards, quick actions and clock Quick Glance shows, moved out of the Quick Glance
// screen into its Settings page (formerly the in-tab drawer). Same stored values.

import React from 'react';
import { useApp } from '../../../core/AppContext';
import { CLOCK_DESIGN_OPTIONS } from '../../../components/Common/ClockWidget';
import type { ClockDesignId } from '../../../core/types';
import { ALL_ACTIONS, ALL_WIDGETS, DEFAULT_CLOCK_CONFIG } from '../quickGlanceCatalog';

export default function QuickGlanceSettings(): React.ReactElement {
  const { settings, patchSettings } = useApp();
  const visibleWidgets = settings.quickGlanceWidgets ?? ALL_WIDGETS.map((w) => w.id);
  const visibleActions = settings.quickGlanceActions ?? ALL_ACTIONS.map((a) => a.id);
  const clockCfg = settings.clockConfig ?? DEFAULT_CLOCK_CONFIG;
  return (
    <div className="dp-stack dp-module-settings-panel" style={{ gap: 10 }}>
      <div className="dp-stack" style={{ gap: 10, fontSize: '0.82rem' }}>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong>Widgets:</strong>
          {ALL_WIDGETS.map((w) => {
            const on = visibleWidgets.includes(w.id);
            return (
              <label key={w.id} className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    void patchSettings({
                      quickGlanceWidgets: on ? visibleWidgets.filter((x) => x !== w.id) : [...visibleWidgets, w.id],
                    })
                  }
                />
                <span>{w.label}</span>
              </label>
            );
          })}
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong>Quick Actions:</strong>
          {ALL_ACTIONS.map((a) => {
            const on = visibleActions.includes(a.id);
            return (
              <label key={a.id} className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    void patchSettings({
                      quickGlanceActions: on ? visibleActions.filter((x) => x !== a.id) : [...visibleActions, a.id],
                    })
                  }
                />
                <span>{a.label}</span>
              </label>
            );
          })}
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <label className="dp-row" style={{ gap: 6 }}>
            <span className="dp-muted">Clock Design:</span>
            <select
              className="dp-select"
              style={{ width: 'auto' }}
              value={clockCfg.design}
              onChange={(e) =>
                void patchSettings({ clockConfig: { ...clockCfg, design: e.target.value as ClockDesignId } })
              }
            >
              {CLOCK_DESIGN_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={clockCfg.showSeconds}
              onChange={(e) => void patchSettings({ clockConfig: { ...clockCfg, showSeconds: e.target.checked } })}
            />
            <span>Show Seconds</span>
          </label>
        </div>
      </div>
    </div>
  );
}
