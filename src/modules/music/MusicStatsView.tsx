import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Award, Download, Flame, Play, Sparkles } from 'lucide-react';
import {
  buildAnnualMusicReview,
  buildListeningDashboardReport,
  exportListeningHistoryCsv,
  exportListeningStatsJson,
  getLocalDateIso,
  musicAnalytics,
  type AnnualMusicReview,
  type ListeningDashboardReport,
} from '../../core/musicAnalytics';
import { formatHalfStars, musicRatings } from '../../core/musicRatings';
import type { EnrichedLibraryTrack } from '../../core/musicCatalog';
import type { NavidromeTrack } from '../../core/navidrome';
import type { NavidromeServerConfig } from '../../core/types';

interface MusicStatsViewProps {
  profileScope: string;
  servers: NavidromeServerConfig[];
  enrichedTracks: EnrichedLibraryTrack[];
  onPlayTrackById: (serverId: string, trackId: string) => void;
  onPlayTracks: (tracks: NavidromeTrack[]) => void;
  onOpenAlbum?: (albumId: string) => void;
  onOpenArtist?: (artistId: string) => void;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const MusicStatsView: React.FC<MusicStatsViewProps> = ({
  profileScope,
  servers,
  enrichedTracks,
  onPlayTrackById,
  onPlayTracks,
  onOpenAlbum,
  onOpenArtist,
}) => {
  const analyticsVer = useSyncExternalStore(musicAnalytics.subscribe, musicAnalytics.getVersion);
  const ratingsVer = useSyncExternalStore(musicRatings.subscribe, musicRatings.getVersion);

  const [rangePreset, setRangePreset] = useState<'7d' | '30d' | '90d' | 'year' | 'all' | 'custom'>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [serverFilter, setServerFilter] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'offline' | 'streamed'>('all');
  const [replayYear, setReplayYear] = useState(new Date().getFullYear());
  const [report, setReport] = useState<ListeningDashboardReport | null>(null);
  const [replay, setReplay] = useState<AnnualMusicReview | null>(null);
  const [showDefinitions, setShowDefinitions] = useState(false);

  const dateBounds = useMemo(() => {
    const now = new Date();
    const toDateIso = getLocalDateIso(now);
    if (rangePreset === 'all') return { fromDateIso: undefined, toDateIso: undefined };
    if (rangePreset === 'custom') return { fromDateIso: customFrom || undefined, toDateIso: customTo || undefined };
    if (rangePreset === 'year') return { fromDateIso: `${now.getFullYear()}-01-01`, toDateIso };
    const days = rangePreset === '7d' ? 7 : rangePreset === '30d' ? 30 : 90;
    const from = new Date(now.getTime() - days * 86_400_000);
    return { fromDateIso: getLocalDateIso(from), toDateIso };
  }, [rangePreset, customFrom, customTo]);

  useEffect(() => {
    let alive = true;
    void buildListeningDashboardReport({
      profileScope,
      fromDateIso: dateBounds.fromDateIso,
      toDateIso: dateBounds.toDateIso,
      serverId: serverFilter || undefined,
      playbackMode: modeFilter,
    }).then((r) => {
      if (alive) setReport(r);
    });
    return () => { alive = false; };
  }, [profileScope, dateBounds.fromDateIso, dateBounds.toDateIso, serverFilter, modeFilter, analyticsVer, ratingsVer]);

  useEffect(() => {
    let alive = true;
    void buildAnnualMusicReview(profileScope, replayYear).then((r) => {
      if (alive) setReplay(r);
    });
    return () => { alive = false; };
  }, [profileScope, replayYear, analyticsVer, ratingsVer]);

  const libraryInsights = useMemo(() => {
    const rated = enrichedTracks.filter((t) => t.ratingHalfStars > 0);
    const highestRated = [...rated].sort((a, b) => b.ratingHalfStars - a.ratingHalfStars || b.playCount - a.playCount).slice(0, 12);
    const lowestRated = [...rated].sort((a, b) => a.ratingHalfStars - b.ratingHalfStars).slice(0, 12);
    const neverPlayed = enrichedTracks.filter((t) => t.playCount === 0).slice(0, 20);
    const forgottenFavorites = enrichedTracks
      .filter((t) => (t.ratingHalfStars >= 16 || t.track.starred) && (t.daysSinceLastPlayed === null || t.daysSinceLastPlayed >= 30))
      .sort((a, b) => b.ratingHalfStars - a.ratingHalfStars)
      .slice(0, 15);
    const formatCounts = new Map<string, number>();
    let totalLibSec = 0;
    for (const t of enrichedTracks) {
      totalLibSec += t.track.durationSec || 0;
      const fmt = (t.formatLower || 'other').toUpperCase();
      formatCounts.set(fmt, (formatCounts.get(fmt) ?? 0) + 1);
    }
    return {
      totalTracks: enrichedTracks.length,
      ratedCount: rated.length,
      offlineCount: enrichedTracks.filter((t) => t.offline).length,
      totalLibHours: totalLibSec / 3600,
      highestRated,
      lowestRated,
      neverPlayed,
      forgottenFavorites,
      formats: Array.from(formatCounts.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [enrichedTracks]);

  const maxGenreSec = Math.max(1, ...(report?.byGenre.map((g) => g.totalListenedSec) ?? [1]));
  const maxDecadeSec = Math.max(1, ...(report?.byDecade.map((g) => g.totalListenedSec) ?? [1]));
  const maxHourMin = Math.max(0.1, ...(report?.byHourOfDay.map((h) => h.minutes) ?? [1]));

  return (
    <div className="dp-stack" style={{ gap: '1rem' }}>
      {/* Filters & Export Header */}
      <div className="dp-card dp-stack" style={{ gap: '0.65rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <strong>Music Statistics &amp; Listening Analytics</strong>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              Measured directly by Planaday across desktop &amp; Android (pauses, buffering &amp; forward seeks excluded; unique coverage capped at 100%).
            </div>
          </div>
          <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setShowDefinitions((v) => !v)}>
              {showDefinitions ? 'Hide Definitions' : 'Metric Definitions'}
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              disabled={!report}
              onClick={() => report && downloadTextFile(`planaday-music-history-${getLocalDateIso()}.csv`, exportListeningHistoryCsv(report.events), 'text/csv;charset=utf-8')}
            >
              <Download size={13} aria-hidden="true" /> Export CSV
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              disabled={!report}
              onClick={() => report && downloadTextFile(`planaday-music-stats-${getLocalDateIso()}.json`, exportListeningStatsJson(report), 'application/json')}
            >
              <Download size={13} aria-hidden="true" /> Export JSON
            </button>
          </div>
        </div>

        <div className="dp-row" style={{ gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {(['7d', '30d', '90d', 'year', 'all', 'custom'] as const).map((p) => (
            <button
              key={p}
              type="button"
              className={`dp-btn dp-btn-sm ${rangePreset === p ? 'dp-btn-primary' : ''}`}
              onClick={() => setRangePreset(p)}
            >
              {p === '7d' ? '7 Days' : p === '30d' ? '30 Days' : p === '90d' ? '90 Days' : p === 'year' ? 'This Year' : p === 'all' ? 'All Time' : 'Custom'}
            </button>
          ))}
          {rangePreset === 'custom' && (
            <>
              <input type="date" className="dp-input" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From date" />
              <span className="dp-muted">to</span>
              <input type="date" className="dp-input" value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label="To date" />
            </>
          )}
          {servers.length > 1 && (
            <select className="dp-input" value={serverFilter} onChange={(e) => setServerFilter(e.target.value)} aria-label="Filter by server">
              <option value="">All Servers</option>
              {servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <select className="dp-input" value={modeFilter} onChange={(e) => setModeFilter(e.target.value as 'all' | 'offline' | 'streamed')} aria-label="Filter by playback mode">
            <option value="all">Offline + Streamed</option>
            <option value="offline">Offline Only</option>
            <option value="streamed">Streamed Only</option>
          </select>
        </div>

        {showDefinitions && (
          <div className="dp-card dp-stack" style={{ gap: '0.3rem', fontSize: '0.8rem', backgroundColor: 'var(--dp-surface-2)' }}>
            <strong>Statistical Definitions</strong>
            <p style={{ margin: 0 }}>• <strong>Qualified Play:</strong> Session meeting your configurable play threshold (default ≥ 30s or ≥ 50% unique song coverage).</p>
            <p style={{ margin: 0 }}>• <strong>Completed Play:</strong> Song reached auto-end or ≥ 80% unique song coverage. Auto-advancing is NEVER counted as a skip.</p>
            <p style={{ margin: 0 }}>• <strong>Unique Coverage %:</strong> Merged disjoint timeline intervals divided by song length — replaying a chorus adds real listened minutes while keeping coverage ≤ 100%.</p>
            <p style={{ margin: 0 }}>• <strong>Early / Late Skip:</strong> Manual Next/Previous before completion (Early ≤ 20% or ≤ 30s; Late between early threshold and completion).</p>
            <p style={{ margin: 0 }}>• <strong>Navidrome Imported vs Planaday Measured:</strong> Historical Navidrome counts are labeled separately and never fabricated into fake daily history.</p>
          </div>
        )}
      </div>

      {/* Lifetime / Filtered KPI Summary */}
      {report && (
        <div className="dp-stats-kpi-grid">
          <div className="dp-stats-kpi">
            <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Listening Time</span>
            <span className="dp-stats-kpi-value">{report.totalHours >= 1 ? `${report.totalHours.toFixed(1)}h` : `${Math.round(report.totalMinutes)}m`}</span>
            <span className="dp-muted" style={{ fontSize: '0.74rem' }}>{Math.round(report.totalMinutes).toLocaleString()} min total</span>
          </div>
          <div className="dp-stats-kpi">
            <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Qualified Plays</span>
            <span className="dp-stats-kpi-value">{report.qualifiedPlays.toLocaleString()}</span>
            <span className="dp-muted" style={{ fontSize: '0.74rem' }}>{report.completedPlays} completed · {report.measuredEventsCount} starts</span>
          </div>
          <div className="dp-stats-kpi">
            <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Avg Song Completion</span>
            <span className="dp-stats-kpi-value">{Math.round(report.avgCompletionPct)}%</span>
            <span className="dp-muted" style={{ fontSize: '0.74rem' }}>Skip rate: {Math.round(report.skipPct)}% ({report.earlySkipCount}E / {report.lateSkipCount}L)</span>
          </div>
          <div className="dp-stats-kpi">
            <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Listening Streak</span>
            <span className="dp-stats-kpi-value"><Flame size={18} style={{ verticalAlign: '-2px' }} aria-hidden="true" /> {report.currentStreakDays}d</span>
            <span className="dp-muted" style={{ fontSize: '0.74rem' }}>Best streak: {report.longestStreakDays} days</span>
          </div>
          <div className="dp-stats-kpi">
            <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Catalog Explored</span>
            <span className="dp-stats-kpi-value">{report.uniqueTracksPlayed}</span>
            <span className="dp-muted" style={{ fontSize: '0.74rem' }}>{report.uniqueArtistsPlayed} artists · {report.uniqueAlbumsPlayed} albums</span>
          </div>
          <div className="dp-stats-kpi">
            <span className="dp-muted" style={{ fontSize: '0.76rem' }}>Offline vs Streamed</span>
            <span className="dp-stats-kpi-value">{report.offlineEvents} / {report.streamedEvents}</span>
            <span className="dp-muted" style={{ fontSize: '0.74rem' }}>{report.newDiscoveries.length} new discoveries</span>
          </div>
        </div>
      )}

      {/* Annual Personalized Music Review ("Planaday Replay") */}
      {replay && (
        <div className="dp-replay-hero dp-stack" style={{ gap: '0.65rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <div className="dp-row" style={{ gap: '0.45rem', alignItems: 'center' }}>
              <Award size={22} aria-hidden="true" />
              <h3 style={{ margin: 0 }}>Planaday {replay.year} Replay — Your Year in Music</h3>
            </div>
            <select
              className="dp-input"
              aria-label="Select Replay Year"
              value={replayYear}
              onChange={(e) => setReplayYear(Number(e.target.value))}
            >
              {[0, 1, 2, 3].map((off) => {
                const y = new Date().getFullYear() - off;
                return <option key={y} value={y}>{y}</option>;
              })}
            </select>
          </div>
          {replay.hasData ? (
            <div className="dp-stats-kpi-grid">
              <div className="dp-stats-kpi">
                <span className="dp-muted">Total Hours</span>
                <strong>{replay.totalHours.toFixed(1)} hrs ({replay.qualifiedPlays} plays)</strong>
              </div>
              <div className="dp-stats-kpi">
                <span className="dp-muted">Top Artist</span>
                <strong>{replay.topArtist ? `${replay.topArtist.label} (${Math.round(replay.topArtist.totalListenedSec / 60)}m)` : '—'}</strong>
              </div>
              <div className="dp-stats-kpi">
                <span className="dp-muted">Top Song</span>
                <strong>{replay.topSong ? `${replay.topSong.title} (${replay.topSong.qualifiedPlays} plays)` : '—'}</strong>
              </div>
              <div className="dp-stats-kpi">
                <span className="dp-muted">Top Album</span>
                <strong>{replay.topAlbum ? replay.topAlbum.label : '—'}</strong>
              </div>
              <div className="dp-stats-kpi">
                <span className="dp-muted">Peak Hour / Month</span>
                <strong>
                  {replay.peakHourOfDay !== null ? `${String(replay.peakHourOfDay).padStart(2, '0')}:00` : '—'}
                  {replay.peakMonth ? ` · ${replay.peakMonth.monthKey}` : ''}
                </strong>
              </div>
              <div className="dp-stats-kpi">
                <span className="dp-muted">Discoveries &amp; Offline</span>
                <strong>{replay.newDiscoveriesCount} new · {Math.round(replay.offlineSharePct)}% offline</strong>
              </div>
            </div>
          ) : (
            <p className="dp-muted" style={{ margin: 0 }}>
              No measured listening sessions recorded in {replay.year} yet — Planaday Replay builds automatically from your real listening activity without inventing history.
            </p>
          )}
        </div>
      )}

      {/* Leaderboards Grid: Most Played Songs, Artists, Albums, Most Skipped, Most Repeated */}
      {report && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '0.85rem' }}>
          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Most Played Songs</strong>
            {report.topSongs.slice(0, 12).map((s, i) => (
              <button
                key={s.key}
                type="button"
                className="dp-btn dp-btn-ghost dp-btn-sm"
                style={{ justifyContent: 'space-between', width: '100%', textAlign: 'left' }}
                onClick={() => onPlayTrackById(s.serverId, s.trackId)}
              >
                <span>{i + 1}. <strong>{s.title}</strong> · <span className="dp-muted">{s.artist}</span></span>
                <span className="dp-muted">{s.qualifiedPlays} plays · {s.totalMinutesListened.toFixed(0)}m · {Math.round(s.avgPlayedPct)}%</span>
              </button>
            ))}
            {report.topSongs.length === 0 && <p className="dp-muted">Play songs to populate this chart.</p>}
          </div>

          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Most Listened Artists</strong>
            {report.topArtists.slice(0, 12).map((a, i) => (
              <button
                key={a.key}
                type="button"
                className="dp-btn dp-btn-ghost dp-btn-sm"
                style={{ justifyContent: 'space-between', width: '100%', textAlign: 'left' }}
                onClick={() => a.entityId && onOpenArtist?.(a.entityId)}
              >
                <span>{i + 1}. <strong>{a.label}</strong></span>
                <span className="dp-muted">{(a.totalListenedSec / 60).toFixed(1)}m · {a.qualifiedPlays} plays</span>
              </button>
            ))}
            {report.topArtists.length === 0 && <p className="dp-muted">No artist activity in selected range.</p>}
          </div>

          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Most Listened Albums</strong>
            {report.topAlbums.slice(0, 12).map((a, i) => (
              <button
                key={a.key}
                type="button"
                className="dp-btn dp-btn-ghost dp-btn-sm"
                style={{ justifyContent: 'space-between', width: '100%', textAlign: 'left' }}
                onClick={() => a.entityId && onOpenAlbum?.(a.entityId)}
              >
                <span>{i + 1}. <strong>{a.label}</strong> {a.subtitle ? <span className="dp-muted">· {a.subtitle}</span> : null}</span>
                <span className="dp-muted">{(a.totalListenedSec / 60).toFixed(1)}m · {a.qualifiedPlays} plays</span>
              </button>
            ))}
            {report.topAlbums.length === 0 && <p className="dp-muted">No album activity in selected range.</p>}
          </div>

          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Most Skipped &amp; Most Repeated</strong>
            {report.mostSkippedSongs.slice(0, 6).map((s) => (
              <div key={`sk_${s.key}`} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
                <span>⏭ {s.title} <span className="dp-muted">({s.artist})</span></span>
                <span className="dp-muted">{s.skipCount} skips ({Math.round(s.skipPct)}%)</span>
              </div>
            ))}
            {report.mostRepeatedSongs.slice(0, 6).map((s) => (
              <div key={`rp_${s.key}`} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
                <span>🔁 {s.title} <span className="dp-muted">({s.artist})</span></span>
                <span className="dp-muted">{s.repeatCount} repeats</span>
              </div>
            ))}
            {!report.mostSkippedSongs.length && !report.mostRepeatedSongs.length && (
              <p className="dp-muted">No skips or repeats recorded in this period.</p>
            )}
          </div>
        </div>
      )}

      {/* Charts: Genre, Decade, Time of Day, Trends */}
      {report && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '0.85rem' }}>
          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Listening Time by Genre</strong>
            {report.byGenre.slice(0, 10).map((g) => (
              <div key={g.key} className="dp-stats-bar-row">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.label}</span>
                <div className="dp-stats-bar-track"><div className="dp-stats-bar-fill" style={{ width: `${Math.max(4, (g.totalListenedSec / maxGenreSec) * 100)}%` }} /></div>
                <span className="dp-muted">{(g.totalListenedSec / 60).toFixed(0)}m</span>
              </div>
            ))}
            {report.byGenre.length === 0 && <p className="dp-muted">No genre data yet.</p>}
          </div>

          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Listening Time by Decade</strong>
            {report.byDecade.slice(0, 10).map((d) => (
              <div key={d.key} className="dp-stats-bar-row">
                <span>{d.label}</span>
                <div className="dp-stats-bar-track"><div className="dp-stats-bar-fill" style={{ width: `${Math.max(4, (d.totalListenedSec / maxDecadeSec) * 100)}%` }} /></div>
                <span className="dp-muted">{(d.totalListenedSec / 60).toFixed(0)}m</span>
              </div>
            ))}
            {report.byDecade.length === 0 && <p className="dp-muted">No release-year metadata recorded yet.</p>}
          </div>

          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Activity by Time of Day (00–23h)</strong>
            <div className="dp-stats-hour-grid" role="img" aria-label="Listening activity by hour of day">
              {report.byHourOfDay.map((h) => (
                <div key={h.hour} className="dp-stats-hour-col" title={`${String(h.hour).padStart(2, '0')}:00 — ${h.minutes.toFixed(1)} min (${h.plays} plays)`}>
                  <div className="dp-stats-hour-bar" style={{ height: `${Math.max(3, (h.minutes / maxHourMin) * 100)}%` }} />
                  <span className="dp-muted" style={{ fontSize: '0.62rem' }}>{h.hour % 6 === 0 ? h.hour : ''}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="dp-card dp-stack" style={{ gap: '0.45rem' }}>
            <strong>Daily / Monthly / Yearly Trends</strong>
            {report.byMonth.slice(-6).map((m) => (
              <div key={m.monthKey} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
                <span>{m.monthKey}</span>
                <span className="dp-muted">{m.minutes.toFixed(0)} min · {m.plays} plays</span>
              </div>
            ))}
            {report.byDay.slice(-7).length > 0 && (
              <div className="dp-muted" style={{ fontSize: '0.76rem', marginTop: 4 }}>
                Last 7 active days: {report.byDay.slice(-7).map((d) => `${d.dateIso.slice(5)} (${Math.round(d.minutes)}m)`).join(' · ')}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Rating & Library Insights: Highest Rated, Lowest Rated, Forgotten Favorites, Never Played */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '0.85rem' }}>
        <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
          <div className="dp-row-between">
            <strong>Highest-Rated Songs</strong>
            {libraryInsights.highestRated.length > 0 && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTracks(libraryInsights.highestRated.map((x) => x.track))}>
                <Play size={12} aria-hidden="true" /> Play
              </button>
            )}
          </div>
          {libraryInsights.highestRated.map((t) => (
            <div key={t.track.id} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
              <span>{t.track.title} <span className="dp-muted">· {t.track.artist}</span></span>
              <strong>{formatHalfStars(t.ratingHalfStars)}</strong>
            </div>
          ))}
          {libraryInsights.highestRated.length === 0 && <p className="dp-muted">Rate songs (1–10★) to see your top rated list.</p>}
        </div>

        <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
          <strong>Lowest-Rated Songs</strong>
          {libraryInsights.lowestRated.map((t) => (
            <div key={t.track.id} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
              <span>{t.track.title} <span className="dp-muted">· {t.track.artist}</span></span>
              <span className="dp-muted">{formatHalfStars(t.ratingHalfStars)}</span>
            </div>
          ))}
          {libraryInsights.lowestRated.length === 0 && <p className="dp-muted">No rated songs yet.</p>}
        </div>

        <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
          <div className="dp-row-between">
            <strong><Sparkles size={14} aria-hidden="true" /> Forgotten Favorites</strong>
            {libraryInsights.forgottenFavorites.length > 0 && (
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTracks(libraryInsights.forgottenFavorites.map((x) => x.track))}>
                <Play size={12} aria-hidden="true" /> Play
              </button>
            )}
          </div>
          {libraryInsights.forgottenFavorites.slice(0, 8).map((t) => (
            <div key={t.track.id} className="dp-row-between" style={{ fontSize: '0.82rem' }}>
              <span>{t.track.title} <span className="dp-muted">· {t.track.artist}</span></span>
              <span className="dp-muted">{t.daysSinceLastPlayed !== null ? `${t.daysSinceLastPlayed}d ago` : 'Unplayed'}</span>
            </div>
          ))}
          {libraryInsights.forgottenFavorites.length === 0 && <p className="dp-muted">All high-rated/starred songs were played recently.</p>}
        </div>

        <div className="dp-card dp-stack" style={{ gap: '0.4rem' }}>
          <strong>Library Health &amp; Never-Played ({libraryInsights.neverPlayed.length}+)</strong>
          <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
            {libraryInsights.totalTracks.toLocaleString()} indexed tracks · {libraryInsights.totalLibHours.toFixed(1)} hrs · {libraryInsights.ratedCount} rated · {libraryInsights.offlineCount} offline
          </div>
          <div className="dp-row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
            {libraryInsights.formats.slice(0, 6).map(([fmt, cnt]) => (
              <span key={fmt} className="dp-badge">{fmt}: {cnt.toLocaleString()}</span>
            ))}
          </div>
          {libraryInsights.neverPlayed.slice(0, 5).map((t) => (
            <div key={t.track.id} className="dp-row-between" style={{ fontSize: '0.78rem' }}>
              <span>🆕 {t.track.title} <span className="dp-muted">· {t.track.artist}</span></span>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => onPlayTracks([t.track])}>Play</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
