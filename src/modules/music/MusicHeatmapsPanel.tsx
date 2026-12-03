import React, { useMemo, useState } from 'react';
import { Calendar, Flame, Play, X } from 'lucide-react';
import {
  buildListeningHeatmaps,
  type HeatmapCell,
  type HeatmapMetric,
} from '../../core/musicAnalytics';
import type { ListeningSessionEvent } from '../../core/offlineMusic';
import type { ArtistAttribution } from '../../core/musicArtistAttribution';

interface MusicHeatmapsPanelProps {
  events: ListeningSessionEvent[];
  artistAttribution?: ArtistAttribution;
  onPlayTrackById: (serverId: string, trackId: string) => void;
}

const METRIC_LABELS: Record<HeatmapMetric, { label: string; unit: string }> = {
  minutes: { label: 'Listening Minutes', unit: 'min' },
  plays: { label: 'Qualified Plays', unit: 'plays' },
  completed: { label: 'Completed Songs', unit: 'completed' },
  skipped: { label: 'Skipped Songs', unit: 'skips' },
  unique_songs: { label: 'Unique Songs', unit: 'songs' },
};

const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const MusicHeatmapsPanel: React.FC<MusicHeatmapsPanelProps> = ({
  events,
  artistAttribution,
  onPlayTrackById,
}) => {
  const [metric, setMetric] = useState<HeatmapMetric>('minutes');
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [granularity, setGranularity] = useState<'week' | 'month' | 'year'>('month');
  const [selectedCell, setSelectedCell] = useState<HeatmapCell | null>(null);
  const selectedArtists = useMemo(() => {
    const totals = new Map<string, { label: string; seconds: number }>();
    for (const event of selectedCell?.events ?? []) {
      for (const share of artistAttribution?.shares(event) ?? []) {
        const prior = totals.get(share.key);
        totals.set(share.key, { label: share.label, seconds: (prior?.seconds ?? 0) + event.listenedSec * share.weight });
      }
    }
    return [...totals.values()].sort((a, b) => b.seconds - a.seconds);
  }, [selectedCell, artistAttribution]);

  const bundle = useMemo(
    () => buildListeningHeatmaps(events, metric, selectedYear),
    [events, metric, selectedYear]
  );

  const metricInfo = METRIC_LABELS[metric];

  // Organize annual GitHub-style days into columns (weeks 0..53) x 7 rows
  const maxWeekIdx = useMemo(
    () => bundle.annualDays.reduce((m, d) => Math.max(m, d.weekIndex), 52),
    [bundle.annualDays]
  );
  const annualByPos = useMemo(() => {
    const map = new Map<string, (typeof bundle.annualDays)[number]>();
    for (const d of bundle.annualDays) map.set(`${d.weekIndex}:${d.dayOfWeek}`, d);
    return map;
  }, [bundle.annualDays]);

  const linearSeries =
    granularity === 'week' ? bundle.byWeek : granularity === 'month' ? bundle.byMonth : bundle.byYear;
  const linearMax = Math.max(
    1,
    granularity === 'week'
      ? bundle.maxValues.week
      : granularity === 'month'
        ? bundle.maxValues.month
        : bundle.maxValues.year
  );

  return (
    <div className="dp-stack" style={{ gap: '0.85rem' }}>
      {/* Metric & Year Switcher */}
      <div className="dp-card dp-stack" style={{ gap: '0.6rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <strong><Flame size={15} style={{ verticalAlign: '-2px' }} /> Interactive Listening Heatmaps</strong>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              Select any cell to inspect the exact underlying songs and listening history.
            </div>
          </div>
          <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            {(Object.keys(METRIC_LABELS) as HeatmapMetric[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`dp-btn dp-btn-sm ${metric === m ? 'dp-btn-primary' : ''}`}
                onClick={() => {
                  setMetric(m);
                  setSelectedCell(null);
                }}
              >
                {METRIC_LABELS[m].label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 1. GitHub-Style Annual Activity Heatmap */}
      <div className="dp-card dp-stack" style={{ gap: '0.55rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
          <strong><Calendar size={14} style={{ verticalAlign: '-2px' }} /> Annual Activity Heatmap ({bundle.year})</strong>
          <div className="dp-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
            <select
              className="dp-input"
              value={bundle.year}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              aria-label="Heatmap year"
            >
              {bundle.availableYears.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <span className="dp-muted" style={{ fontSize: '0.73rem' }}>Less</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span key={lvl} className={`dp-heatmap-swatch lvl-${lvl}`} aria-hidden="true" />
            ))}
            <span className="dp-muted" style={{ fontSize: '0.73rem' }}>More</span>
          </div>
        </div>

        <div className="dp-music-table-scroll" role="region" aria-label={`Annual Listening Heatmap ${bundle.year}`} tabIndex={0}>
          <div className="dp-heatmap-annual">
            <div className="dp-heatmap-dow-labels" aria-hidden="true">
              {DOW_NAMES.map((d) => <span key={d}>{d}</span>)}
            </div>
            <div
              className="dp-heatmap-annual-grid"
              style={{ gridTemplateColumns: `repeat(${maxWeekIdx + 1}, 13px)` }}
            >
              {Array.from({ length: 7 }, (_, dow) =>
                Array.from({ length: maxWeekIdx + 1 }, (_, wk) => {
                  const cell = annualByPos.get(`${wk}:${dow}`);
                  if (!cell) return <span key={`${wk}-${dow}`} className="dp-heatmap-cell empty" />;
                  return (
                    <button
                      key={cell.dateIso}
                      type="button"
                      className={`dp-heatmap-cell lvl-${cell.intensity} ${selectedCell?.key === cell.key ? 'is-active' : ''}`}
                      title={`${cell.dateIso}: ${cell.value} ${metricInfo.unit} (${cell.eventCount} events)`}
                      aria-label={`${cell.dateIso}: ${cell.value} ${metricInfo.unit}`}
                      onClick={() => setSelectedCell(cell)}
                    />
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 2. 7-Day × 24-Hour Listening Heatmap */}
      <div className="dp-card dp-stack" style={{ gap: '0.55rem' }}>
        <strong>7-Day × 24-Hour Listening Heatmap ({metricInfo.label})</strong>
        <div className="dp-music-table-scroll" role="region" aria-label="7-Day by 24-Hour Listening Heatmap" tabIndex={0}>
          <div className="dp-heatmap-matrix">
            <div className="dp-heatmap-matrix-header">
              <span />
              {Array.from({ length: 24 }, (_, h) => (
                <span key={h} className="dp-muted" style={{ fontSize: '0.68rem', textAlign: 'center' }}>
                  {h}
                </span>
              ))}
            </div>
            {bundle.dayByHourMatrix.map((row, dow) => (
              <div key={dow} className="dp-heatmap-matrix-row">
                <span className="dp-muted" style={{ fontSize: '0.74rem', fontWeight: 600 }}>{DOW_NAMES[dow]}</span>
                {row.map((cell) => (
                  <button
                    key={cell.key}
                    type="button"
                    className={`dp-heatmap-cell matrix lvl-${cell.intensity} ${selectedCell?.key === cell.key ? 'is-active' : ''}`}
                    title={`${cell.label}: ${cell.value} ${metricInfo.unit} (${cell.eventCount} events)`}
                    aria-label={`${cell.label}: ${cell.value} ${metricInfo.unit}`}
                    onClick={() => setSelectedCell(cell)}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 3. Hour-of-Day, Day-of-Week & Week/Month/Year Rollups */}
      <div className="dp-music-grid-2">
        <div className="dp-card dp-stack" style={{ gap: '0.5rem' }}>
          <strong>By Day of Week ({metricInfo.label})</strong>
          <div className="dp-stack" style={{ gap: '0.3rem' }}>
            {bundle.byDayOfWeek.map((cell) => (
              <button
                key={cell.key}
                type="button"
                className="dp-music-bar-btn"
                onClick={() => setSelectedCell(cell)}
              >
                <span style={{ width: 34, textAlign: 'left' }}>{cell.label}</span>
                <div className="dp-music-progress-bar" style={{ flex: 1 }}>
                  <div style={{ width: `${bundle.maxValues.dayOfWeek > 0 ? (cell.value / bundle.maxValues.dayOfWeek) * 100 : 0}%` }} />
                </div>
                <span style={{ width: 64, textAlign: 'right', fontSize: '0.76rem' }}>{cell.value} {metricInfo.unit}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="dp-card dp-stack" style={{ gap: '0.5rem' }}>
          <div className="dp-row-between">
            <strong>By {granularity === 'week' ? 'Weeks' : granularity === 'month' ? 'Months' : 'Years'}</strong>
            <div className="dp-row" style={{ gap: '0.25rem' }}>
              {(['week', 'month', 'year'] as const).map((g) => (
                <button key={g} type="button" className={`dp-btn dp-btn-sm ${granularity === g ? 'dp-btn-primary' : ''}`} onClick={() => setGranularity(g)}>
                  {g === 'week' ? 'Weeks' : g === 'month' ? 'Months' : 'Years'}
                </button>
              ))}
            </div>
          </div>
          {linearSeries.length === 0 ? (
            <div className="dp-muted" style={{ fontSize: '0.8rem' }}>No measured listening events yet.</div>
          ) : (
            <div className="dp-stack" style={{ gap: '0.28rem', maxHeight: 220, overflowY: 'auto' }}>
              {linearSeries.slice(-18).map((cell) => (
                <button key={cell.key} type="button" className="dp-music-bar-btn" onClick={() => setSelectedCell(cell)}>
                  <span style={{ width: 72, textAlign: 'left', fontSize: '0.75rem' }}>{cell.label}</span>
                  <div className="dp-music-progress-bar" style={{ flex: 1 }}>
                    <div style={{ width: `${(cell.value / linearMax) * 100}%` }} />
                  </div>
                  <span style={{ width: 64, textAlign: 'right', fontSize: '0.75rem' }}>{cell.value} {metricInfo.unit}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Selected Cell Underlying Listening History Drill-Down */}
      {selectedCell && (
        <div className="dp-card dp-stack" style={{ gap: '0.5rem' }}>
          <div className="dp-row-between">
            <div>
              <strong>Underlying Listening History · {selectedCell.label}</strong>
              <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                {selectedCell.value} {metricInfo.unit} across {selectedCell.events.length} measured playback event(s)
              </div>
            </div>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSelectedCell(null)} aria-label="Close cell details">
              <X size={14} />
            </button>
          </div>
          {selectedArtists.length > 0 && <p className="dp-muted">
            Artists by listening time · {selectedArtists.slice(0, 8).map((a) => `${a.label} (${(a.seconds / 60).toFixed(1)}m)`).join(' · ')}
          </p>}
          {selectedCell.events.length === 0 ? (
            <div className="dp-muted" style={{ fontSize: '0.82rem' }}>No listening recorded in this bucket.</div>
          ) : (
            <div className="dp-music-track-list" style={{ maxHeight: 260, overflowY: 'auto' }}>
              {selectedCell.events.slice(0, 80).map((ev) => (
                <div key={ev.id} className="dp-music-track-row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{ev.title}</div>
                    <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                      {ev.artist} · {ev.album} · {ev.startedAt.slice(11, 16)} · {Math.round(ev.listenedSec)}s ({ev.uniqueCoveragePct.toFixed(0)}%)
                    </div>
                  </div>
                  <span className="dp-badge">{ev.outcome.replace('_', ' ')}</span>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => onPlayTrackById(ev.serverId, ev.trackId)}
                    aria-label={`Play ${ev.title}`}
                  >
                    <Play size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
