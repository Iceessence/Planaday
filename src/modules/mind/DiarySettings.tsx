// Prompt 2.4 (UX-24-E1): Diary settings, moved out of the Diary screen into its Settings page (formerly the in-tab
// drawer). Same stored values.

import React from 'react';
import { useApp } from '../../core/AppContext';
import type { PaperMaterial } from '../../core/types';

export default function DiarySettings(): React.ReactElement {
  const { settings, patchSettings } = useApp();
  const ratingScale = settings.diaryRatingScale ?? { min: 1, max: 10, step: 1 };
  return (
    <div className="dp-stack dp-module-settings-panel" style={{ gap: 10 }}>
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.83rem' }}>
        <label className="dp-row" style={{ gap: 6 }}>
          <span className="dp-muted">Paper Surface:</span>
          <select
            className="dp-select"
            style={{ width: 'auto' }}
            value={settings.paperMaterial}
            onChange={(e) => void patchSettings({ paperMaterial: e.target.value as PaperMaterial })}
          >
            <option value="plain">Plain Stationery</option>
            <option value="dot">Dot Grid</option>
            <option value="lined">Lined Journal</option>
            <option value="grid">Graph Grid</option>
            <option value="cornell">Cornell</option>
          </select>
        </label>
        <label className="dp-row" style={{ gap: 6 }}>
          <span className="dp-muted">Rating Scale:</span>
          <select
            aria-label="Diary rating scale"
            className="dp-select"
            style={{ width: 'auto' }}
            value={`${ratingScale.min}-${ratingScale.max}-${ratingScale.step}`}
            onChange={(e) => {
              const [mn, mx, st] = e.target.value.split('-').map(Number);
              void patchSettings({ diaryRatingScale: { min: mn, max: mx, step: st } });
            }}
          >
            <option value="1-10-1">1 – 10 (Default)</option>
            <option value="1-10-0.5">1 – 10 (Decimals 0.5)</option>
            <option value="0-10-1">0 – 10</option>
            <option value="1-5-1">1 – 5</option>
            <option value="1-100-1">1 – 100</option>
          </select>
        </label>
        <label className="dp-row" style={{ gap: 6 }}>
          <span className="dp-muted">Font Size:</span>
          <input
            type="range"
            min={13}
            max={22}
            value={settings.fontSizePx}
            onChange={(e) => void patchSettings({ fontSizePx: Number(e.target.value) })}
          />
          <span>{settings.fontSizePx}px</span>
        </label>
      </div>
      {(settings.customMoods?.length > 0 || settings.customDiaryPrompts?.length > 0) && (
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6, fontSize: '0.78rem' }}>
          {(settings.customMoods ?? []).map((cm) => (
            <span key={cm} className="dp-pill">
              Mood: {cm}
              <button
                type="button"
                aria-label={`Remove custom mood ${cm}`}
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', paddingInlineStart: 4, minWidth: 24, minHeight: 24, color: 'inherit' }}
                onClick={() => void patchSettings({ customMoods: (settings.customMoods ?? []).filter((x) => x !== cm) })}
              >
                ×
              </button>
            </span>
          ))}
          {(settings.customDiaryPrompts ?? []).map((cp, i) => (
            <span key={i} className="dp-pill">
              Prompt: {cp.slice(0, 28)}…
              <button
                type="button"
                aria-label="Remove custom diary prompt"
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', paddingInlineStart: 4, minWidth: 24, minHeight: 24, color: 'inherit' }}
                onClick={() => void patchSettings({ customDiaryPrompts: (settings.customDiaryPrompts ?? []).filter((_, idx) => idx !== i) })}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
