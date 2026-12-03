import React, { useEffect, useState } from 'react';
import { Award, Download, FileText, Image as ImageIcon, Play, Sparkles, TrendingUp } from 'lucide-react';
import {
  buildListeningDashboardReport,
  buildMusicWrapped,
  compareListeningPeriods,
  exportWrappedToPdfBytes,
  exportWrappedToPngBlob,
  getLocalDateIso,
  type MusicWrappedReport,
  type AnalyticsQueryFilter,
  type PeriodComparisonReport,
  type WrappedPreset,
} from '../../core/musicAnalytics';
import { formatHalfStars } from '../../core/musicRatings';

interface MusicWrappedPanelProps {
  profileScope: string;
  serverId?: string;
  /** Prompt 1.8: device scope selected in Music Statistics (empty = All My Devices). */
  deviceIds?: string[];
  artistAttribution?: AnalyticsQueryFilter['artistAttribution'];
  playbackMode?: AnalyticsQueryFilter['playbackMode'];
  refreshKey: number;
  onPlayTrackById: (serverId: string, trackId: string) => void;
  onToast: (msg: string) => void;
}

function triggerBlobDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const MusicWrappedPanel: React.FC<MusicWrappedPanelProps> = ({
  profileScope,
  serverId,
  deviceIds,
  artistAttribution,
  playbackMode,
  refreshKey,
  onPlayTrackById,
  onToast,
}) => {
  const curYear = new Date().getFullYear();
  const [preset, setPreset] = useState<WrappedPreset>('annual');
  const [anchorDate, setAnchorDate] = useState(getLocalDateIso());
  const [customFrom, setCustomFrom] = useState(`${curYear}-01-01`);
  const [customTo, setCustomTo] = useState(getLocalDateIso());
  const [viewMode, setViewMode] = useState<'presentation' | 'analytical' | 'compare'>('presentation');
  const [wrapped, setWrapped] = useState<MusicWrappedReport | null>(null);
  const [exporting, setExporting] = useState(false);

  // Period Comparison state
  const [cmpFromA, setCmpFromA] = useState(`${curYear - 1}-01-01`);
  const [cmpToA, setCmpToA] = useState(`${curYear - 1}-12-31`);
  const [cmpFromB, setCmpFromB] = useState(`${curYear}-01-01`);
  const [cmpToB, setCmpToB] = useState(`${curYear}-12-31`);
  const [comparison, setComparison] = useState<PeriodComparisonReport | null>(null);
  const deviceKey = (deviceIds ?? []).join('|');

  useEffect(() => {
    let alive = true;
    void buildMusicWrapped(profileScope, preset, {
      anchorDateIso: anchorDate,
      customFrom,
      customTo,
      serverId,
      deviceIds,
      artistAttribution,
      playbackMode,
    }).then((res) => {
      if (alive) setWrapped(res);
    });
    return () => { alive = false; };
  }, [profileScope, preset, anchorDate, customFrom, customTo, serverId, deviceKey, refreshKey, artistAttribution, playbackMode]);

  useEffect(() => {
    if (viewMode !== 'compare') return;
    let alive = true;
    void Promise.all([
      buildListeningDashboardReport({ profileScope, fromDateIso: cmpFromA, toDateIso: cmpToA, serverId, deviceIds, artistAttribution, playbackMode }),
      buildListeningDashboardReport({ profileScope, fromDateIso: cmpFromB, toDateIso: cmpToB, serverId, deviceIds, artistAttribution, playbackMode }),
    ]).then(([a, b]) => {
      if (alive) setComparison(compareListeningPeriods(a, b, `${cmpFromA}–${cmpToA}`, `${cmpFromB}–${cmpToB}`));
    });
    return () => { alive = false; };
  }, [viewMode, profileScope, cmpFromA, cmpToA, cmpFromB, cmpToB, serverId, deviceKey, refreshKey, artistAttribution, playbackMode]);

  const handleExportPng = async () => {
    if (!wrapped) return;
    setExporting(true);
    try {
      const blob = await exportWrappedToPngBlob(wrapped);
      if (blob) {
        triggerBlobDownload(`planaday-wrapped-${wrapped.preset}-${getLocalDateIso()}.png`, blob);
        onToast('Saved Music Wrapped PNG card!');
      }
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    if (!wrapped) return;
    setExporting(true);
    try {
      const bytes = await exportWrappedToPdfBytes(wrapped);
      const copy = new Uint8Array(bytes);
      triggerBlobDownload(`planaday-wrapped-${wrapped.preset}-${getLocalDateIso()}.pdf`, new Blob([copy], { type: 'application/pdf' }));
      onToast('Saved Music Wrapped PDF report!');
    } finally {
      setExporting(false);
    }
  };

  const handleExportJson = () => {
    if (!wrapped) return;
    const blob = new Blob([JSON.stringify(wrapped, null, 2)], { type: 'application/json' });
    triggerBlobDownload(`planaday-wrapped-${wrapped.preset}-${getLocalDateIso()}.json`, blob);
    onToast('Saved Music Wrapped JSON!');
  };

  return (
    <div className="dp-stack" style={{ gap: '0.85rem' }}>
      {/* Controls Bar */}
      <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <strong><Sparkles size={15} style={{ verticalAlign: '-2px' }} /> Personal Music Wrapped</strong>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              100% private on-device listening reviews (never sent to external AI services).
            </div>
          </div>
          <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
            <button type="button" className="dp-btn dp-btn-sm" disabled={!wrapped || exporting} onClick={() => void handleExportPng()}>
              <ImageIcon size={13} /> Export PNG
            </button>
            <button type="button" className="dp-btn dp-btn-sm" disabled={!wrapped || exporting} onClick={() => void handleExportPdf()}>
              <FileText size={13} /> Export PDF
            </button>
            <button type="button" className="dp-btn dp-btn-sm" disabled={!wrapped} onClick={handleExportJson}>
              <Download size={13} /> Export JSON
            </button>
          </div>
        </div>

        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div className="dp-row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
            {([
              ['weekly', 'Weekly'],
              ['monthly', 'Monthly'],
              ['quarterly', 'Quarterly'],
              ['annual', 'Annual'],
              ['lifetime', 'Lifetime'],
              ['custom', 'Custom Range'],
            ] as Array<[WrappedPreset, string]>).map(([p, lbl]) => (
              <button key={p} type="button" className={`dp-btn dp-btn-sm ${preset === p ? 'dp-btn-primary' : ''}`} onClick={() => setPreset(p)}>
                {lbl}
              </button>
            ))}
          </div>

          <div className="dp-row" style={{ gap: '0.3rem' }}>
            <button type="button" className={`dp-btn dp-btn-sm ${viewMode === 'presentation' ? 'dp-btn-primary' : ''}`} onClick={() => setViewMode('presentation')}>
              Presentation
            </button>
            <button type="button" className={`dp-btn dp-btn-sm ${viewMode === 'analytical' ? 'dp-btn-primary' : ''}`} onClick={() => setViewMode('analytical')}>
              Analytical
            </button>
            <button type="button" className={`dp-btn dp-btn-sm ${viewMode === 'compare' ? 'dp-btn-primary' : ''}`} onClick={() => setViewMode('compare')}>
              Compare Periods
            </button>
          </div>
        </div>

        {preset !== 'lifetime' && preset !== 'custom' && (
          <label className="dp-field-inline">
            <span>Reference Date</span>
            <input type="date" className="dp-input" value={anchorDate} onChange={(e) => setAnchorDate(e.target.value)} />
          </label>
        )}
        {preset === 'custom' && (
          <div className="dp-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            <input type="date" className="dp-input" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label="Custom from date" />
            <span className="dp-muted">to</span>
            <input type="date" className="dp-input" value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label="Custom to date" />
          </div>
        )}
      </div>

      {/* Presentation & Analytical Views */}
      {viewMode !== 'compare' && wrapped && (
        <div className="dp-stack" style={{ gap: '0.85rem' }}>
          {/* Hero Wrapped Poster Card */}
          <div className="dp-wrapped-hero">
            <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <div style={{ fontSize: '0.76rem', letterSpacing: '0.12em', textTransform: 'uppercase', opacity: 0.85 }}>
                  Planaday Music Wrapped
                </div>
                <h2 style={{ margin: '0.15rem 0 0.25rem' }}>{wrapped.title}</h2>
                <div style={{ fontSize: '0.84rem', opacity: 0.85 }}>{wrapped.subtitle}</div>
              </div>
              {wrapped.peakHourOfDay !== null && (
                <div className="dp-badge">
                  Peak: {wrapped.peakDayOfWeek || 'Day'} · {String(wrapped.peakHourOfDay).padStart(2, '0')}:00
                </div>
              )}
            </div>

            {!wrapped.hasData ? (
              <div style={{ marginTop: '0.85rem', fontSize: '0.86rem', opacity: 0.9 }}>
                No measured Planaday plays recorded in this window yet. Play music or switch to Lifetime to review your listening!
              </div>
            ) : (
              <div className="dp-music-kpi-grid" style={{ marginTop: '0.85rem' }}>
                <div className="dp-wrapped-stat"><span>Hours Listened</span><strong>{wrapped.totalHours.toFixed(1)}h</strong></div>
                <div className="dp-wrapped-stat"><span>Qualified Plays</span><strong>{wrapped.totalPlays}</strong></div>
                <div className="dp-wrapped-stat"><span>Unique Songs</span><strong>{wrapped.uniqueSongs}</strong></div>
                <div className="dp-wrapped-stat"><span>Unique Artists</span><strong>{wrapped.uniqueArtists}</strong></div>
                <div className="dp-wrapped-stat"><span>Unique Albums</span><strong>{wrapped.uniqueAlbums}</strong></div>
                <div className="dp-wrapped-stat"><span>Longest Streak</span><strong>{wrapped.longestStreakDays}d</strong></div>
              </div>
            )}
          </div>

          {wrapped.hasData && (
            <>
              <div className="dp-music-grid-2">
                <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
                  <strong>Top Songs</strong>
                  {wrapped.topSongs.slice(0, viewMode === 'presentation' ? 5 : 10).map((s, idx) => (
                    <div key={s.key} className="dp-music-track-row">
                      <span className="dp-muted" style={{ width: 22 }}>#{idx + 1}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{s.title}</div>
                        <div className="dp-muted" style={{ fontSize: '0.75rem' }}>{s.artist} · {s.qualifiedPlays} plays · {s.totalMinutesListened.toFixed(1)}m</div>
                      </div>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTrackById(s.serverId, s.trackId)} aria-label={`Play ${s.title}`}>
                        <Play size={12} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
                  <strong>Top Artists &amp; Albums</strong>
                  {wrapped.topArtists.slice(0, 5).map((a, idx) => (
                    <div key={a.key} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
                      <span><strong>#{idx + 1} {a.label}</strong></span>
                      <span className="dp-muted">{(a.totalListenedSec / 60).toFixed(1)}m · {Number(a.qualifiedPlays.toFixed(2))} {wrapped.artistCredit.allocation === 'equal' ? 'play credits' : 'plays'}</span>
                    </div>
                  ))}
                  <hr style={{ border: 0, borderTop: '1px solid var(--dp-border)', margin: '0.3rem 0' }} />
                  {wrapped.topAlbums.slice(0, 4).map((al, idx) => (
                    <div key={al.key} className="dp-row-between" style={{ fontSize: '0.8rem' }}>
                      <span>💿 #{idx + 1} {al.label} <span className="dp-muted">({al.subtitle})</span></span>
                      <span className="dp-muted">{(al.totalListenedSec / 60).toFixed(1)}m</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="dp-music-grid-2">
                <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
                  <strong>Favorite Genres &amp; Taste Shifts</strong>
                  <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                    Artist Diversity: <strong>{wrapped.diversity.artistDiversityPct.toFixed(0)}%</strong> · Genre Diversity: <strong>{wrapped.diversity.genreDiversityPct.toFixed(0)}%</strong>
                  </div>
                  {wrapped.favoriteGenres.slice(0, 6).map((g) => (
                    <div key={g.key} className="dp-row-between" style={{ fontSize: '0.8rem' }}>
                      <span>{g.label}</span>
                      <span className="dp-muted">{(g.totalListenedSec / 60).toFixed(1)}m · {g.qualifiedPlays} plays</span>
                    </div>
                  ))}
                  {wrapped.preferenceShifts.length > 0 && (
                    <div className="dp-stack" style={{ gap: '0.2rem', marginTop: '0.35rem' }}>
                      <strong style={{ fontSize: '0.8rem' }}><TrendingUp size={13} style={{ verticalAlign: '-2px' }} /> Shifts vs Previous Period</strong>
                      {wrapped.preferenceShifts.slice(0, 4).map((sh) => (
                        <div key={sh.genre} className="dp-row-between" style={{ fontSize: '0.76rem' }}>
                          <span>{sh.genre}</span>
                          <span>{sh.deltaPct >= 0 ? `+${sh.deltaPct}%` : `${sh.deltaPct}%`} ({sh.currentSharePct}%)</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
                  <strong><Award size={14} style={{ verticalAlign: '-2px' }} /> Highest Rated, Discoveries &amp; Milestones</strong>
                  {wrapped.highestRatedSongs.slice(0, 4).map((r) => (
                    <div key={r.trackId} className="dp-row-between" style={{ fontSize: '0.78rem' }}>
                      <span>{r.title} — <span className="dp-muted">{r.artist}</span></span>
                      <span className="dp-badge">{formatHalfStars(r.halfStars)}</span>
                    </div>
                  ))}
                  {wrapped.mostSkippedSongs.length > 0 && (
                    <div className="dp-muted" style={{ fontSize: '0.76rem', marginTop: '0.25rem' }}>
                      Most Skipped: {wrapped.mostSkippedSongs.slice(0, 3).map((s) => `${s.title} (${s.skipCount})`).join(', ')}
                    </div>
                  )}
                  <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                    New Discoveries in period: <strong>{wrapped.newDiscoveries.length}</strong> · Avg Completion: <strong>{wrapped.avgCompletionPct}%</strong> · Offline Share: <strong>{wrapped.offlineSharePct}%</strong>
                  </div>
                  {wrapped.milestonesReachedInPeriod.length > 0 && (
                    <div className="dp-row" style={{ flexWrap: 'wrap', gap: '0.3rem', marginTop: '0.25rem' }}>
                      {wrapped.milestonesReachedInPeriod.map((m) => (
                        <span key={m} className="dp-badge">🏆 {m}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Period-vs-Period Comparison */}
      {viewMode === 'compare' && (
        <div className="dp-card dp-stack" style={{ gap: '0.75rem' }}>
          <strong>Compare Two Listening Periods</strong>
          <div className="dp-music-grid-2">
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <strong>Period A:</strong>
              <input type="date" className="dp-input" value={cmpFromA} onChange={(e) => setCmpFromA(e.target.value)} />
              <span>to</span>
              <input type="date" className="dp-input" value={cmpToA} onChange={(e) => setCmpToA(e.target.value)} />
            </div>
            <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <strong>Period B:</strong>
              <input type="date" className="dp-input" value={cmpFromB} onChange={(e) => setCmpFromB(e.target.value)} />
              <span>to</span>
              <input type="date" className="dp-input" value={cmpToB} onChange={(e) => setCmpToB(e.target.value)} />
            </div>
          </div>

          {comparison && (
            <div className="dp-stack" style={{ gap: '0.6rem' }}>
              <div className="dp-music-table-scroll" role="region" aria-label="Period Comparison Table" tabIndex={0}>
                <table className="dp-music-table">
                  <thead>
                    <tr>
                      <th scope="col">Metric</th>
                      <th scope="col">Period A</th>
                      <th scope="col">Period B</th>
                      <th scope="col">Delta (B − A)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr><td>Listening Hours</td><td>{comparison.hoursA}h</td><td>{comparison.hoursB}h</td><td>{comparison.hoursDelta >= 0 ? `+${comparison.hoursDelta}h` : `${comparison.hoursDelta}h`}</td></tr>
                    <tr><td>Qualified Plays</td><td>{comparison.playsA}</td><td>{comparison.playsB}</td><td>{comparison.playsDelta >= 0 ? `+${comparison.playsDelta}` : comparison.playsDelta}</td></tr>
                    <tr><td>Unique Songs / Artists</td><td>{comparison.uniqueSongsA} / {comparison.uniqueArtistsA}</td><td>{comparison.uniqueSongsB} / {comparison.uniqueArtistsB}</td><td>{comparison.uniqueSongsB - comparison.uniqueSongsA} songs</td></tr>
                    <tr><td>Avg Completion / Skip %</td><td>{comparison.completionPctA}% / {comparison.skipPctA}%</td><td>{comparison.completionPctB}% / {comparison.skipPctB}%</td><td>{(comparison.completionPctB - comparison.completionPctA).toFixed(1)}% comp</td></tr>
                    <tr><td>Artist / Genre Diversity</td><td>{comparison.diversityA.artistDiversityPct}% / {comparison.diversityA.genreDiversityPct}%</td><td>{comparison.diversityB.artistDiversityPct}% / {comparison.diversityB.genreDiversityPct}%</td><td>{(comparison.diversityB.artistDiversityPct - comparison.diversityA.artistDiversityPct).toFixed(1)}%</td></tr>
                  </tbody>
                </table>
              </div>

              {comparison.genreShifts.length > 0 && (
                <div className="dp-stack" style={{ gap: '0.25rem' }}>
                  <strong style={{ fontSize: '0.84rem' }}>Genre Share Shifts</strong>
                  {comparison.genreShifts.slice(0, 6).map((g) => (
                    <div key={g.genre} className="dp-row-between" style={{ fontSize: '0.78rem' }}>
                      <span>{g.genre}</span>
                      <span>A: {g.shareAPct}% → B: {g.shareBPct}% ({g.deltaPct >= 0 ? `+${g.deltaPct}%` : `${g.deltaPct}%`})</span>
                    </div>
                  ))}
                </div>
              )}

              {comparison.newArtistsInB.length > 0 && (
                <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  <strong>New Top Artists in Period B:</strong> {comparison.newArtistsInB.join(', ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
