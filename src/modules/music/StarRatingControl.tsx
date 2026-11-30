import React, { useState } from 'react';
import { Star, X } from 'lucide-react';
import { formatHalfStars, formatHalfStarsNumeric } from '../../core/musicRatings';

interface StarRatingControlProps {
  /** Exact integer half-star units: 0 = unrated, 1 = 0.5★, 2 = 1.0★ .. 20 = 10.0★ */
  halfStars: number;
  onChange: (nextHalfStars: number) => void | Promise<void>;
  allowHalfStarMinimum?: boolean;
  mode?: 'interactive' | 'compact';
  showSlider?: boolean;
  showQuickButtons?: boolean;
  label?: string;
}

const QUICK_HALF_STAR_PRESETS = [
  { half: 10, label: '5★' },
  { half: 14, label: '7★' },
  { half: 16, label: '8★' },
  { half: 17, label: '8.5★' },
  { half: 18, label: '9★' },
  { half: 19, label: '9.5★' },
  { half: 20, label: '10★' },
];

export const StarRatingControl: React.FC<StarRatingControlProps> = ({
  halfStars,
  onChange,
  allowHalfStarMinimum = false,
  mode = 'interactive',
  showSlider = true,
  showQuickButtons = true,
  label = 'Song rating (1 to 10 stars)',
}) => {
  const [expanded, setExpanded] = useState(false);
  const [hoverHalf, setHoverHalf] = useState<number | null>(null);
  const displayHalf = hoverHalf !== null ? hoverHalf : halfStars;
  const minHalf = allowHalfStarMinimum ? 1 : 2;

  if (mode === 'compact' && !expanded) {
    return (
      <button
        type="button"
        className={`dp-star10-badge ${halfStars > 0 ? 'rated' : ''}`}
        aria-label={`${label}: ${formatHalfStars(halfStars)}. Click to change rating.`}
        onClick={(e) => {
          e.stopPropagation();
          setExpanded(true);
        }}
      >
        <Star size={12} fill={halfStars > 0 ? 'currentColor' : 'none'} aria-hidden="true" />
        <span>{halfStars > 0 ? formatHalfStarsNumeric(halfStars) : 'Rate'}</span>
      </button>
    );
  }

  return (
    <div
      className="dp-star10-wrap"
      role="group"
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      onMouseLeave={() => setHoverHalf(null)}
    >
      <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <div className="dp-star10-stars">
          {Array.from({ length: 10 }, (_, idx) => {
            const starNum = idx + 1;
            const leftVal = starNum * 2 - 1; // e.g., star 1 -> 1 (0.5★), star 2 -> 3 (1.5★)
            const rightVal = starNum * 2;    // e.g., star 1 -> 2 (1.0★), star 10 -> 20 (10.0★)
            const fillPct = displayHalf >= rightVal ? 100 : displayHalf >= leftVal ? 50 : 0;
            const leftSelectable = leftVal >= minHalf;
            return (
              <span key={starNum} className="dp-star10-cell">
                {leftSelectable && (
                  <button
                    type="button"
                    className="dp-star10-half left"
                    aria-label={`Rate ${(leftVal / 2).toFixed(1)} stars`}
                    onMouseEnter={() => setHoverHalf(leftVal)}
                    onClick={() => void onChange(halfStars === leftVal ? 0 : leftVal)}
                  />
                )}
                <button
                  type="button"
                  className="dp-star10-half right"
                  style={leftSelectable ? undefined : { left: 0, width: '100%' }}
                  aria-label={`Rate ${starNum}.0 stars`}
                  onMouseEnter={() => setHoverHalf(rightVal)}
                  onClick={() => void onChange(halfStars === rightVal ? 0 : rightVal)}
                />
                <span className="dp-star10-glyph" aria-hidden="true">
                  <Star size={20} />
                  {fillPct > 0 && (
                    <span className="star-fill" style={{ width: `${fillPct}%` }}>
                      <Star size={20} fill="currentColor" />
                    </span>
                  )}
                </span>
              </span>
            );
          })}
        </div>

        <span className={`dp-star10-badge ${displayHalf > 0 ? 'rated' : ''}`}>
          {formatHalfStars(displayHalf)}
        </span>

        {halfStars > 0 && (
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            aria-label="Clear rating"
            onClick={() => void onChange(0)}
          >
            <X size={12} aria-hidden="true" /> Clear
          </button>
        )}

        {mode === 'compact' && (
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setExpanded(false)}>
            Done
          </button>
        )}
      </div>

      {showSlider && (
        <div className="dp-row" style={{ gap: '0.5rem', alignItems: 'center' }}>
          <input
            type="range"
            className="dp-music-slider"
            style={{
              maxWidth: 260,
              '--attr-min': 0,
              '--attr-max': 20,
              '--control-value': halfStars,
            } as React.CSSProperties}
            min={0}
            max={20}
            step={1}
            value={halfStars}
            aria-label="Fine rating slider (0.5 star steps)"
            aria-valuetext={formatHalfStars(halfStars)}
            onChange={(e) => {
              const raw = Number(e.target.value);
              if (raw > 0 && raw < minHalf) void onChange(minHalf);
              else void onChange(raw);
            }}
          />
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            aria-label="Decrease rating by half star"
            onClick={() => {
              const next = halfStars - 1;
              void onChange(next < minHalf ? 0 : next);
            }}
          >
            −0.5
          </button>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            aria-label="Increase rating by half star"
            onClick={() => {
              const next = halfStars === 0 ? minHalf : Math.min(20, halfStars + 1);
              void onChange(next);
            }}
          >
            +0.5
          </button>
        </div>
      )}

      {showQuickButtons && (
        <div className="dp-row" style={{ gap: '0.25rem', flexWrap: 'wrap' }}>
          {QUICK_HALF_STAR_PRESETS.map((p) => (
            <button
              key={p.half}
              type="button"
              className={`dp-btn dp-btn-sm ${halfStars === p.half ? 'dp-btn-primary' : ''}`}
              onClick={() => void onChange(p.half)}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
