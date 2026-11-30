import React, { useMemo, useState } from 'react';
import { BarChart3, Columns3, ListMusic } from 'lucide-react';
import {
  sortPlaylistStats,
  type ComprehensivePlaylistStats,
  type PlaylistStatSortKey,
} from '../../core/musicPlaylistStats';
import { formatHalfStars } from '../../core/musicRatings';

interface PlaylistStatsPanelProps {
  statsList: ComprehensivePlaylistStats[];
  selectedPlaylistId?: string | null;
  onSelectPlaylist?: (id: string) => void;
}

function fmtHoursMin(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function fmtBytes(bytes: number): string {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export const PlaylistStatsPanel: React.FC<PlaylistStatsPanelProps> = ({
  statsList,
  selectedPlaylistId,
  onSelectPlaylist,
}) => {
  const [sortKey, setSortKey] = useState<PlaylistStatSortKey>('directPlaylistListenedSec');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [inspectId, setInspectId] = useState<string>(selectedPlaylistId || statsList[0]?.id || '');
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const sorted = useMemo(() => sortPlaylistStats(statsList, sortKey, sortDir), [statsList, sortKey, sortDir]);
  const activeStats = useMemo(
    () => statsList.find((s) => s.id === (selectedPlaylistId || inspectId)) ?? sorted[0] ?? null,
    [statsList, selectedPlaylistId, inspectId, sorted]
  );
  const compared = useMemo(
    () => statsList.filter((s) => compareIds.includes(s.id)).slice(0, 4),
    [statsList, compareIds]
  );

  const toggleSort = (k: PlaylistStatSortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(k);
      setSortDir(k === 'name' ? 'asc' : 'desc');
    }
  };

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(-4)));
  };

  if (!statsList.length) {
    return (
      <div className="dp-card dp-muted" style={{ fontSize: '0.84rem' }}>
        Create or sync playlists to view comprehensive 20-metric playlist statistics and comparisons.
      </div>
    );
  }

  return (
    <div className="dp-stack" style={{ gap: '0.8rem' }}>
      {/* Sortable All-Playlists Analytics Table */}
      <div className="dp-card dp-stack" style={{ gap: '0.55rem' }}>
        <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
          <strong><BarChart3 size={15} style={{ verticalAlign: '-2px' }} /> Playlist Statistics &amp; Comparison ({statsList.length})</strong>
          <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
            Direct playlist plays are tracked separately from general library plays of the same songs.
          </span>
        </div>

        <div className="dp-music-table-scroll" role="region" aria-label="Playlist Statistics Table" tabIndex={0}>
          <table className="dp-music-table">
            <thead>
              <tr>
                <th scope="col">Cmp</th>
                {([
                  ['name', 'Playlist'],
                  ['totalSongs', 'Songs'],
                  ['totalDurationSec', 'Duration'],
                  ['avgRatingHalfStars', 'Avg ★'],
                  ['directPlaylistListenedSec', 'Direct Time'],
                  ['directPlaylistQualifiedPlays', 'Direct Plays'],
                  ['directPlaylistSkipRatePct', 'Skip %'],
                  ['directPlaylistAvgCompletionPct', 'Comp %'],
                  ['neverPlayedSongsCount', 'Unheard'],
                  ['downloadedSongsCount', 'Offline'],
                  ['totalDownloadBytes', 'DL Size'],
                ] as Array<[PlaylistStatSortKey, string]>).map(([k, label]) => (
                  <th
                    key={k}
                    scope="col"
                    aria-sort={sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    <button type="button" onClick={() => toggleSort(k)}>
                      {label}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((st) => (
                <tr
                  key={st.id}
                  className={activeStats?.id === st.id ? 'is-selected' : undefined}
                  onClick={() => {
                    setInspectId(st.id);
                    onSelectPlaylist?.(st.id);
                  }}
                >
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={compareIds.includes(st.id)}
                      onChange={() => toggleCompare(st.id)}
                      aria-label={`Compare ${st.name}`}
                    />
                  </td>
                  <td>
                    <strong>{st.name}</strong>{' '}
                    <span className="dp-badge">{st.kind === 'manual' ? 'Manual' : st.kind === 'smart' ? 'Smart' : 'Auto ★'}</span>
                  </td>
                  <td>{st.totalSongs}</td>
                  <td>{fmtHoursMin(st.totalDurationSec)}</td>
                  <td>{st.avgRatingHalfStars > 0 ? formatHalfStars(Math.round(st.avgRatingHalfStars)) : '—'}</td>
                  <td>{fmtHoursMin(st.directPlaylistListenedSec)}</td>
                  <td>{st.directPlaylistQualifiedPlays}</td>
                  <td>{st.directPlaylistSkipRatePct.toFixed(0)}%</td>
                  <td>{st.directPlaylistAvgCompletionPct.toFixed(0)}%</td>
                  <td>{st.neverPlayedSongsCount}</td>
                  <td>{st.downloadedSongsCount}</td>
                  <td>{fmtBytes(st.totalDownloadBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Playlist Detailed Breakdown (All 20 Metrics!) */}
      {activeStats && (
        <div className="dp-card dp-stack" style={{ gap: '0.7rem' }}>
          <div className="dp-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <strong><ListMusic size={15} style={{ verticalAlign: '-2px' }} /> {activeStats.name} — Detailed Statistics</strong>
            <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
              Created: {activeStats.createdAt?.slice(0, 10) || '—'} · Modified: {activeStats.lastModifiedAt?.slice(0, 10) || '—'} · Last Played: {activeStats.lastPlayedAt?.slice(0, 10) || 'Never'}
            </div>
          </div>

          <div className="dp-music-kpi-grid">
            <div className="dp-music-kpi"><span>Songs / Duration</span><strong>{activeStats.totalSongs} · {fmtHoursMin(activeStats.totalDurationSec)}</strong></div>
            <div className="dp-music-kpi"><span>Avg Rating</span><strong>{activeStats.avgRatingHalfStars > 0 ? `${(activeStats.avgRatingHalfStars / 2).toFixed(2)}★` : 'Unrated'}</strong></div>
            <div className="dp-music-kpi"><span>Artists / Albums</span><strong>{activeStats.uniqueArtists} / {activeStats.uniqueAlbums}</strong></div>
            <div className="dp-music-kpi"><span>Played VIA Playlist</span><strong>{fmtHoursMin(activeStats.directPlaylistListenedSec)} ({activeStats.directPlaylistQualifiedPlays} plays)</strong></div>
            <div className="dp-music-kpi"><span>General Member Plays</span><strong>{fmtHoursMin(activeStats.generalTracksListenedSec)} ({activeStats.generalTracksQualifiedPlays} plays)</strong></div>
            <div className="dp-music-kpi"><span>Playlist Skip / Comp</span><strong>{activeStats.directPlaylistSkipRatePct.toFixed(1)}% / {activeStats.directPlaylistAvgCompletionPct.toFixed(0)}%</strong></div>
            <div className="dp-music-kpi"><span>Unheard / Unrated</span><strong>{activeStats.neverPlayedSongsCount} / {activeStats.unratedSongsCount}</strong></div>
            <div className="dp-music-kpi"><span>Offline Downloaded</span><strong>{activeStats.downloadedSongsCount} ({fmtBytes(activeStats.totalDownloadBytes)})</strong></div>
          </div>

          <div className="dp-music-grid-3">
            <div className="dp-stack" style={{ gap: '0.25rem' }}>
              <strong style={{ fontSize: '0.82rem' }}>Genre Distribution</strong>
              {activeStats.genreDistribution.slice(0, 6).map((g) => (
                <div key={g.genre} className="dp-row-between" style={{ fontSize: '0.77rem' }}>
                  <span>{g.genre}</span>
                  <span>{g.count} ({g.pct}%)</span>
                </div>
              ))}
            </div>
            <div className="dp-stack" style={{ gap: '0.25rem' }}>
              <strong style={{ fontSize: '0.82rem' }}>Release Decades</strong>
              {activeStats.releaseYearDistribution.slice(0, 6).map((d) => (
                <div key={d.decade} className="dp-row-between" style={{ fontSize: '0.77rem' }}>
                  <span>{d.decade}</span>
                  <span>{d.count} ({d.pct}%)</span>
                </div>
              ))}
            </div>
            <div className="dp-stack" style={{ gap: '0.25rem' }}>
              <strong style={{ fontSize: '0.82rem' }}>Audio Quality &amp; Ratings</strong>
              {activeStats.audioQualityDistribution.slice(0, 5).map((q) => (
                <div key={q.tier} className="dp-row-between" style={{ fontSize: '0.77rem' }}>
                  <span>{q.tier}</span>
                  <span>{q.count} ({q.pct}%)</span>
                </div>
              ))}
              {activeStats.ratingDistribution.slice(0, 4).map((r) => (
                <div key={r.halfStars} className="dp-row-between" style={{ fontSize: '0.75rem', opacity: 0.85 }}>
                  <span>{r.label}</span>
                  <span>{r.count} songs</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Comparison */}
      {compared.length >= 2 && (
        <div className="dp-card dp-stack" style={{ gap: '0.55rem' }}>
          <div className="dp-row-between">
            <strong><Columns3 size={15} style={{ verticalAlign: '-2px' }} /> Side-by-Side Playlist Comparison ({compared.length})</strong>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setCompareIds([])}>Clear</button>
          </div>
          <div className="dp-music-table-scroll" role="region" aria-label="Playlist Comparison" tabIndex={0}>
            <table className="dp-music-table">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  {compared.map((c) => <th key={c.id} scope="col">{c.name}</th>)}
                </tr>
              </thead>
              <tbody>
                <tr><td>Songs / Duration</td>{compared.map((c) => <td key={c.id}>{c.totalSongs} ({fmtHoursMin(c.totalDurationSec)})</td>)}</tr>
                <tr><td>Avg Rating</td>{compared.map((c) => <td key={c.id}>{c.avgRatingHalfStars > 0 ? `${(c.avgRatingHalfStars / 2).toFixed(2)}★` : '—'}</td>)}</tr>
                <tr><td>Unique Artists / Albums</td>{compared.map((c) => <td key={c.id}>{c.uniqueArtists} / {c.uniqueAlbums}</td>)}</tr>
                <tr><td>Direct Playlist Time</td>{compared.map((c) => <td key={c.id}>{fmtHoursMin(c.directPlaylistListenedSec)} ({c.directPlaylistQualifiedPlays} plays)</td>)}</tr>
                <tr><td>General Member Plays</td>{compared.map((c) => <td key={c.id}>{fmtHoursMin(c.generalTracksListenedSec)} ({c.generalTracksQualifiedPlays} plays)</td>)}</tr>
                <tr><td>Direct Skip / Completion</td>{compared.map((c) => <td key={c.id}>{c.directPlaylistSkipRatePct.toFixed(1)}% / {c.directPlaylistAvgCompletionPct.toFixed(0)}%</td>)}</tr>
                <tr><td>Unheard / Unrated</td>{compared.map((c) => <td key={c.id}>{c.neverPlayedSongsCount} / {c.unratedSongsCount}</td>)}</tr>
                <tr><td>Offline Storage</td>{compared.map((c) => <td key={c.id}>{c.downloadedSongsCount} ({fmtBytes(c.totalDownloadBytes)})</td>)}</tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
